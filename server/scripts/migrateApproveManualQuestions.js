import path from 'node:path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { Question } from '../src/models/Question.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function migrateDb(label, uri) {
  if (!uri) {
    console.log(`[migrateApproveManualQuestions] Skipping ${label}: URI not set`);
    return;
  }
  await connectDB(uri);
  const res = await Question.updateMany(
    {
      source: { $in: ['manual', 'csv'] },
      approved: { $ne: true },
    },
    { $set: { approved: true } }
  );
  const remainingUnapprovedManual = await Question.countDocuments({
    source: { $in: ['manual', 'csv'] },
    approved: { $ne: true },
  });
  const unapprovedAi = await Question.countDocuments({
    source: 'ai',
    approved: { $ne: true },
  });
  console.log(
    JSON.stringify({
      db: label,
      matched: res.matchedCount ?? res.n ?? 0,
      modified: res.modifiedCount ?? res.nModified ?? 0,
      remainingUnapprovedManual,
      unapprovedAiUntouched: unapprovedAi,
    })
  );
  await disconnectDB();
}

await migrateDb('learnnest', process.env.MONGODB_URI);
await migrateDb('learnnest_test', process.env.MONGODB_URI_TEST);
