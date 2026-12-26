import mongoose from 'mongoose';

const { Schema } = mongoose;

export const MATERIAL_KINDS = ['note', 'formula', 'pyq'];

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

const materialSchema = new Schema(
  {
    batchIds: [{ type: Schema.Types.ObjectId, ref: 'Batch', required: true }],
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    unitId: { type: Schema.Types.ObjectId, default: null },
    topicId: { type: Schema.Types.ObjectId, default: null },
    kind: { type: String, enum: MATERIAL_KINDS, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    files: { type: [fileSchema], default: [] },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdDate: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
    hidden: { type: Boolean, default: false },
    hiddenAt: { type: Date, default: null },
    hiddenBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

materialSchema.index({ batchIds: 1, subjectId: 1, kind: 1 });
materialSchema.index({ hidden: 1, createdAt: -1 });

export const Material =
  mongoose.models.Material || mongoose.model('Material', materialSchema);
