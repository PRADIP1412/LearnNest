/**
 * Non-destructive index creator & verifier across all 30 Mongoose models.
 * - Uses ONLY `Model.createIndexes()` (NEVER `syncIndexes()` or `dropIndex()`).
 * - Never inserts, modifies, or deletes any document.
 *
 * Usage:
 *   node scripts/ensureIndexes.js          # defaults to learnnest (MONGODB_URI)
 *   node scripts/ensureIndexes.js learnnest_demo
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function resolveTarget(arg) {
  const base = process.env.MONGODB_URI;
  if (!base) throw new Error('MONGODB_URI is missing in server/.env');
  if (!arg || arg === 'learnnest') {
    const dbName = base.split('?')[0].split('/').pop();
    return { uri: base, dbName };
  }
  const m = base.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)\/[^?]*(\?.*)?$/i);
  if (!m) throw new Error('Invalid MONGODB_URI format');
  return { uri: `${m[1]}/${arg}${m[2] || ''}`, dbName: arg };
}

const targetArg = process.argv[2] || 'learnnest';
const { uri, dbName } = resolveTarget(targetArg);

await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
if (mongoose.connection.name !== dbName) {
  throw new Error(`Expected database "${dbName}", connected to "${mongoose.connection.name}"`);
}

// Import every Mongoose model so all 30 schemas are registered.
const modelFiles = [
  'ActivityLog.js',
  'Announcement.js',
  'Assignment.js',
  'Attempt.js',
  'Attendance.js',
  'Backup.js',
  'Batch.js',
  'Bookmark.js',
  'Competition.js',
  'Conversation.js',
  'Counter.js',
  'Course.js',
  'Doubt.js',
  'Enrollment.js',
  'Event.js',
  'FeePlan.js',
  'Invoice.js',
  'Lecture.js',
  'Material.js',
  'Message.js',
  'Notification.js',
  'Payment.js',
  'PtmSlot.js',
  'Question.js',
  'Refund.js',
  'RevisionItem.js',
  'Salary.js',
  'Setting.js',
  'SharedDoubt.js',
  'StudentIdCard.js',
  'Subject.js',
  'Submission.js',
  'TeacherLeave.js',
  'Test.js',
  'Ticket.js',
  'User.js',
  'WatchProgress.js',
];

for (const file of modelFiles) {
  await import(`../src/models/${file}`);
}

const models = Object.values(mongoose.models).sort((a, b) =>
  a.modelName.localeCompare(b.modelName)
);

const report = [];
for (const Model of models) {
  await Model.createIndexes();
  const indexes = await Model.collection.indexes();
  report.push({
    model: Model.modelName,
    collection: Model.collection.name,
    indexCount: indexes.length,
    indexes: indexes.map((i) => i.name),
  });
}

await mongoose.disconnect();
console.log(
  JSON.stringify(
    {
      dbName,
      modelsChecked: models.length,
      totalIndexes: report.reduce((sum, r) => sum + r.indexCount, 0),
      models: report,
    },
    null,
    2
  )
);
