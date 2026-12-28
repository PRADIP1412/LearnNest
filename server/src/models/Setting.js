import mongoose from 'mongoose';

const { Schema } = mongoose;

const settingSchema = new Schema(
  {
    key: {
      type: String,
      default: 'institute',
      unique: true,
      trim: true,
    },
    instituteName: {
      type: String,
      default: 'LearnNest Tuition',
      trim: true,
    },
    logo: {
      type: new Schema(
        {
          publicId: { type: String, trim: true },
          url: { type: String, trim: true },
        },
        { _id: false }
      ),
      default: null,
    },
    address: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    contactPhone: {
      type: String,
      default: '',
      trim: true,
      maxlength: 40,
    },
    contactEmail: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    websiteTagline: {
      type: String,
      default: '',
      trim: true,
      maxlength: 180,
    },
    aboutText: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1500,
    },
    timingsText: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    academicYear: {
      type: String,
      default: '2026-27',
      trim: true,
    },
    lowAttendancePercent: {
      type: Number,
      default: 75,
      min: 1,
      max: 100,
    },
    lowAttendanceMinClasses: {
      type: Number,
      default: 5,
      min: 1,
      max: 100,
    },
    // AI features default OFF: institute teaches Std 1-12; AI is not for school students under Google's terms.
    aiEnabled: {
      type: Boolean,
      default: false,
    },
    aiDailyLimit: {
      type: Number,
      default: 50,
      min: 1,
    },
    aiChatStudentDailyLimit: {
      type: Number,
      default: 20,
      min: 1,
      max: 500,
    },
    aiChatGlobalDailyLimit: {
      type: Number,
      default: 200,
      min: 1,
      max: 10000,
    },
    aiQuestionGenDailyLimit: {
      type: Number,
      default: 20,
      min: 1,
      max: 1000,
    },
    dailyQuizDurationMin: {
      type: Number,
      default: 10,
      min: 1,
      max: 120,
    },
    dailyEmailCap: {
      type: Number,
      default: 250,
      min: 1,
      max: 10000,
    },
    passwordResetEmailReserve: {
      type: Number,
      default: 30,
      min: 0,
      max: 1000,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const Setting =
  mongoose.models.Setting || mongoose.model('Setting', settingSchema);
