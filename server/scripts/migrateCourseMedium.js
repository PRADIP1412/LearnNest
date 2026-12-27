import path from 'node:path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { Course } from '../src/models/Course.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export async function migrateCourseMediumOnCurrentDb() {
  const indexes = await Course.collection.indexes();
  let droppedLegacy = false;
  for (const idx of indexes) {
    if (
      idx.name === 'name_1_stream_1' ||
      (idx.unique &&
        idx.key &&
        idx.key.name === 1 &&
        idx.key.stream === 1 &&
        !idx.key.medium)
    ) {
      await Course.collection.dropIndex(idx.name);
      droppedLegacy = true;
    }
  }

  const upd = await Course.updateMany(
    { $or: [{ medium: { $exists: false } }, { medium: null }, { medium: '' }] },
    { $set: { medium: 'English' } }
  );

  await Course.syncIndexes();
  const afterIndexes = await Course.collection.indexes();
  const hasNewIndex = afterIndexes.some(
    (idx) =>
      idx.unique &&
      idx.key?.name === 1 &&
      idx.key?.stream === 1 &&
      idx.key?.medium === 1
  );

  return {
    droppedLegacy,
    backfilledMedium: upd.modifiedCount ?? upd.nModified ?? 0,
    hasNewIndex,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [label, uri] of [
    ['learnnest', process.env.MONGODB_URI],
    ['learnnest_test', process.env.MONGODB_URI_TEST],
  ]) {
    if (!uri) continue;
    await connectDB(uri);
    const res = await migrateCourseMediumOnCurrentDb();
    console.log(JSON.stringify({ db: label, ...res }));
    await disconnectDB();
  }
}
