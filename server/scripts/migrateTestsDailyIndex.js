import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { Test } from '../src/models/Test.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function migrate() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is missing.');
    process.exit(1);
  }
  const dbName = uri.split('?')[0].split('/').pop();
  if (!dbName) {
    console.error('MONGODB_URI has no database name.');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const col = Test.collection;
  const before = await col.indexes().catch(() => []);
  const hadLegacy = before.some((idx) => idx.name === 'batchIds_1_date_1');

  let droppedLegacy = false;
  if (hadLegacy) {
    await col.dropIndex('batchIds_1_date_1');
    droppedLegacy = true;
  }

  // Ensure new partial unique index exists cleanly (idempotent)
  await col.createIndex(
    { batchIds: 1, subjectId: 1, date: 1 },
    {
      name: 'batchIds_1_subjectId_1_date_1',
      unique: true,
      partialFilterExpression: { kind: 'daily', date: { $type: 'string', $gt: '' } },
    }
  );

  const after = await col.indexes();
  const hasNew = after.some((idx) => idx.name === 'batchIds_1_subjectId_1_date_1' && idx.unique);
  const stillHasLegacy = after.some((idx) => idx.name === 'batchIds_1_date_1');

  console.log(JSON.stringify({
    database: dbName,
    droppedLegacy,
    stillHasLegacy,
    hasNewUniqueIndex: hasNew,
    indexes: after.map((i) => ({ name: i.name, key: i.key, unique: Boolean(i.unique) })),
  }, null, 2));

  await mongoose.disconnect();
  if (stillHasLegacy || !hasNew) process.exit(1);
}

migrate().catch(async (err) => {
  console.error('Migration failed:', err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
