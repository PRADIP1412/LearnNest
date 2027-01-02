/**
 * Standalone encrypted backup restore tool (Prompt 9.7 FE10).
 *
 * SAFETY GUARANTEES:
 * - Discovers encrypted `manifest.enc` + chunks PURELY from Cloudinary using ONLY
 *   Cloudinary credentials + BACKUP_ENCRYPTION_KEY (works even if the source DB is lost!).
 * - Strictly REFUSES `learnnest` (case-insensitive) and the database in MONGODB_URI.
 * - Strictly REFUSES any non-empty target database (NO `--drop-target` flag!).
 *
 * Usage:
 *   node scripts/restoreBackup.js --target-db learnnest_restore_verify [--source-db learnnest] [--backup-id bk_...]
 */
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {
  discoverBackupsInCloudinary,
  downloadAndVerifyBackupChunk,
  fetchAndDecryptManifest,
  getBackupKeyBuffer,
} from '../src/services/backup.service.js';
import { parseMongoTarget } from '../src/config/testDb.js';

const { EJSON } = mongoose.mongo.BSON;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function replaceDbInUri(uri, targetDbName) {
  const m = String(uri).match(/^(mongodb(?:\+srv)?:\/\/[^/]+)\/[^?]*(\?.*)?$/i);
  if (!m) throw new Error('Invalid MONGODB_URI format');
  return `${m[1]}/${targetDbName}${m[2] || ''}`;
}

export function assertSafeRestoreTarget(targetDb, productionUri) {
  const clean = String(targetDb || '').trim();
  if (!clean) {
    throw new Error('Missing --target-db. Restoring requires an explicit separate empty database name.');
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(clean)) {
    throw new Error('Invalid --target-db name (use letters, digits, _ or - only).');
  }
  if (clean.toLowerCase() === 'learnnest') {
    throw new Error('REFUSED: Cannot restore into the production "learnnest" database.');
  }
  if (productionUri) {
    const parsed = parseMongoTarget(productionUri);
    if (parsed.dbName && parsed.dbName.toLowerCase() === clean.toLowerCase()) {
      throw new Error(
        `REFUSED: --target-db ("${clean}") matches MONGODB_URI database ("${parsed.dbName}").`
      );
    }
  }
  return clean;
}

/**
 * Restores an encrypted backup directly from Cloudinary (or mocked adapter)
 * into an EMPTY target mongoose connection/db without touching the source database.
 */
export async function restoreBackupToEmptyDb({
  targetDbName,
  targetMongooseDb,
  sourceDbName,
  backupId = '',
  keyHexOverride,
  productionUri = process.env.MONGODB_URI,
}) {
  assertSafeRestoreTarget(targetDbName, productionUri);

  // Requirement #8: Strictly refuse ANY non-empty database (NO --drop-target!).
  const existingCols = await targetMongooseDb.listCollections().toArray();
  if (existingCols.length > 0) {
    throw new Error(
      `REFUSED: Target database "${targetDbName}" is not empty (${existingCols.length} collections found). Create a brand-new empty database to restore into.`
    );
  }

  const keyBuf = getBackupKeyBuffer(keyHexOverride);
  const discovered = await discoverBackupsInCloudinary({ dbName: sourceDbName });
  if (!discovered.length) {
    throw new Error(`No encrypted backup manifests found in Cloudinary for source DB "${sourceDbName}".`);
  }

  const chosen = backupId
    ? discovered.find((b) => b.backupId === backupId)
    : discovered[0];
  if (!chosen) {
    throw new Error(`Backup "${backupId}" not found in Cloudinary for source DB "${sourceDbName}".`);
  }

  const manifest = await fetchAndDecryptManifest({
    manifestPublicId: chosen.manifestPublicId,
    keyBuf,
  });

  const sortedChunks = [...(manifest.chunks || [])].sort(
    (a, b) => Number(a.partIndex) - Number(b.partIndex)
  );
  const gzParts = [];
  for (const chunk of sortedChunks) {
    const plainChunk = await downloadAndVerifyBackupChunk({ chunk, keyBuf });
    gzParts.push(plainChunk);
  }

  const ndjsonBuf = zlib.gunzipSync(Buffer.concat(gzParts));
  const lines = ndjsonBuf.toString('utf8').split('\n').filter(Boolean);

  const pendingDocsByCol = new Map();
  const indexesByCol = new Map();
  let totalRestored = 0;

  const flushBatch = async (colName) => {
    const batch = pendingDocsByCol.get(colName);
    if (!batch || batch.length === 0) return;
    await targetMongooseDb.collection(colName).insertMany(batch, { ordered: false });
    totalRestored += batch.length;
    pendingDocsByCol.set(colName, []);
  };

  for (const line of lines) {
    const rec = EJSON.parse(line, { relaxed: false });
    if (rec.t === 'col') {
      indexesByCol.set(rec.name, rec.indexes || []);
      if (!pendingDocsByCol.has(rec.name)) {
        pendingDocsByCol.set(rec.name, []);
        await targetMongooseDb.createCollection(rec.name).catch(() => {});
      }
    } else if (rec.t === 'doc') {
      if (!pendingDocsByCol.has(rec.col)) pendingDocsByCol.set(rec.col, []);
      const arr = pendingDocsByCol.get(rec.col);
      arr.push(rec.d);
      if (arr.length >= 200) {
        await flushBatch(rec.col);
      }
    }
  }

  for (const colName of pendingDocsByCol.keys()) {
    await flushBatch(colName);
  }

  for (const [colName, indexes] of indexesByCol.entries()) {
    if (!indexes.length) continue;
    const col = targetMongooseDb.collection(colName);
    for (const idx of indexes) {
      const { key, v, ns, ...opts } = idx;
      if (key) await col.createIndex(key, opts);
    }
  }

  // Verify per-collection counts & preserved BSON types (ObjectId, Date)
  const verification = [];
  let allMatched = true;
  let objectIdVerified = false;
  let dateVerified = false;

  for (const colMeta of manifest.collections || []) {
    const restoredCount = await targetMongooseDb.collection(colMeta.name).countDocuments();
    const matched = restoredCount === colMeta.documentCount;
    if (!matched) allMatched = false;

    const sample = restoredCount > 0 ? await targetMongooseDb.collection(colMeta.name).findOne({}) : null;
    if (sample?._id instanceof mongoose.Types.ObjectId) objectIdVerified = true;
    if (sample) {
      for (const val of Object.values(sample)) {
        if (val instanceof Date) dateVerified = true;
      }
    }

    verification.push({
      collection: colMeta.name,
      expectedCount: colMeta.documentCount,
      restoredCount,
      matched,
    });
  }

  return {
    backupId: manifest.backupId,
    sourceDbName: manifest.dbName,
    targetDbName,
    snapshotMode: manifest.snapshotMode,
    documentCountExpected: manifest.documentCount,
    documentCountRestored: totalRestored,
    allMatched,
    objectIdVerified,
    dateVerified,
    verification,
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--drop-target') {
      throw new Error('--drop-target has been removed for safety. Restore only into an empty database.');
    }
    if (arg === '--target-db') out.targetDb = argv[++i];
    else if (arg === '--source-db') out.sourceDb = argv[++i];
    else if (arg === '--backup-id') out.backupId = argv[++i];
  }
  return out;
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  (async () => {
    const args = parseCliArgs(process.argv.slice(2));
    const baseUri = process.env.MONGODB_URI;
    if (!baseUri) throw new Error('MONGODB_URI is required to build the target cluster connection URI.');
    const targetDbName = assertSafeRestoreTarget(args.targetDb, baseUri);
    const sourceDbName = args.sourceDb || parseMongoTarget(baseUri).dbName || 'learnnest';
    const targetUri = replaceDbInUri(baseUri, targetDbName);

    const conn = await mongoose.createConnection(targetUri, { serverSelectionTimeoutMS: 10000 }).asPromise();
    try {
      const report = await restoreBackupToEmptyDb({
        targetDbName,
        targetMongooseDb: conn.db,
        sourceDbName,
        backupId: args.backupId || '',
        productionUri: baseUri,
      });
      console.log(JSON.stringify(report, null, 2));
      if (!report.allMatched) {
        process.exitCode = 1;
      }
    } finally {
      await conn.close();
    }
  })().catch((err) => {
    console.error(`[restoreBackup] ${err.message}`);
    process.exit(1);
  });
}
