import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { PassThrough } from 'node:stream';
import { v2 as cloudinary } from 'cloudinary';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { Backup } from '../models/Backup.js';
import { Counter } from '../models/Counter.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { getDbFolderPrefix, deleteCloudinaryAsset } from '../utils/cloudinary.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';

const { EJSON } = mongoose.mongo.BSON;

// Cloudinary Free raw_max_size_bytes is 10,485,760 (10 MB). Use 8 MB max per chunk (including header/IV/tag).
export const BACKUP_MAGIC = Buffer.from('LNBK1', 'ascii'); // 5 bytes
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_OVERHEAD = BACKUP_MAGIC.length + IV_BYTES + TAG_BYTES; // 33 bytes
export const DEFAULT_CHUNK_PLAIN_BYTES = 8 * 1024 * 1024 - HEADER_OVERHEAD;
const STALE_LOCK_MS = 30 * 60 * 1000;
const LOCK_KEY = 'db_backup_active_lock';

let backupAdapterOverride = null;

/** Test helper to inject a mock Cloudinary raw storage adapter (null restores real Cloudinary). */
export function setBackupStorageAdapterOverride(adapter) {
  backupAdapterOverride = adapter || null;
}

function ensureCloudinaryConfigured() {
  const env = getEnv();
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError('Cloudinary is not configured for backups.', {
      statusCode: 503,
      code: 'BACKUP_STORAGE_UNAVAILABLE',
    });
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return env;
}

export function getBackupKeyBuffer(hexKeyOverride) {
  const raw = hexKeyOverride !== undefined ? hexKeyOverride : getEnv().BACKUP_ENCRYPTION_KEY;
  if (!raw || !/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new AppError(
      'BACKUP_ENCRYPTION_KEY is missing or invalid (expected 64 hex characters / 32 bytes).',
      { statusCode: 503, code: 'BACKUP_KEY_MISSING' }
    );
  }
  return Buffer.from(raw, 'hex');
}

export function getKeyFingerprint(keyBuf) {
  return crypto.createHash('sha256').update(keyBuf).digest('hex').slice(0, 8);
}

/**
 * Encrypts a single Buffer using AES-256-GCM with a fresh random 12-byte IV.
 * Binary format: [5B "LNBK1"][12B IV][16B AuthTag][Ciphertext]
 */
export function encryptBackupBuffer(plainBuf, keyBuf) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_MAGIC, iv, tag, ciphertext]);
}

/**
 * Decrypts and authenticates a Buffer created by `encryptBackupBuffer`.
 * Fails immediately on wrong key, wrong magic header, truncation, or any bit tampering.
 */
export function decryptBackupBuffer(encBuf, keyBuf) {
  if (!Buffer.isBuffer(encBuf) || encBuf.length < HEADER_OVERHEAD) {
    throw new Error('Encrypted backup chunk is corrupted or truncated.');
  }
  const magic = encBuf.subarray(0, BACKUP_MAGIC.length);
  if (!magic.equals(BACKUP_MAGIC)) {
    throw new Error('Invalid backup format header (expected LNBK1).');
  }
  const iv = encBuf.subarray(BACKUP_MAGIC.length, BACKUP_MAGIC.length + IV_BYTES);
  const tag = encBuf.subarray(
    BACKUP_MAGIC.length + IV_BYTES,
    BACKUP_MAGIC.length + IV_BYTES + TAG_BYTES
  );
  const ciphertext = encBuf.subarray(HEADER_OVERHEAD);

  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function getBackupFolder(backupId, dbNameOverride) {
  return `${getDbFolderPrefix(dbNameOverride)}/backups/${backupId}`;
}

async function uploadEncryptedRaw({ buffer, folder, publicId }) {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const fullPublicId = `${folder}/${publicId}`;

  if (backupAdapterOverride?.uploadRaw) {
    const res = await backupAdapterOverride.uploadRaw({ buffer, folder, publicId, fullPublicId });
    return {
      publicId: res?.publicId || fullPublicId,
      bytes: buffer.length,
      sha256,
    };
  }

  ensureCloudinaryConfigured();
  const result = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: 'raw',
        type: 'authenticated',
        overwrite: false,
      },
      (err, res) => {
        if (err) return reject(err);
        return resolve(res);
      }
    );
    const pt = new PassThrough();
    pt.end(buffer);
    pt.pipe(stream);
  });

  return {
    publicId: result.public_id || fullPublicId,
    bytes: Number(result.bytes || buffer.length),
    sha256,
  };
}

async function deleteEncryptedRaw(publicId, dbNameOverride) {
  if (!publicId) return;
  if (backupAdapterOverride?.deleteRaw) {
    await backupAdapterOverride.deleteRaw(publicId);
    return;
  }
  await deleteCloudinaryAsset(publicId, {
    resourceType: 'raw',
    type: 'authenticated',
    dbNameOverride,
  });
}

async function listBackupResources(prefix) {
  if (backupAdapterOverride?.listRaw) {
    return backupAdapterOverride.listRaw(prefix);
  }
  ensureCloudinaryConfigured();
  const out = [];
  let nextCursor = undefined;
  do {
    const res = await cloudinary.api.resources({
      type: 'authenticated',
      resource_type: 'raw',
      prefix,
      max_results: 500,
      ...(nextCursor ? { next_cursor: nextCursor } : {}),
    });
    out.push(...(res?.resources || []));
    nextCursor = res?.next_cursor;
  } while (nextCursor);
  return out;
}

async function downloadEncryptedRaw(publicId) {
  if (backupAdapterOverride?.downloadRaw) {
    return backupAdapterOverride.downloadRaw(publicId);
  }
  ensureCloudinaryConfigured();
  const url = cloudinary.utils.private_download_url(publicId, '', {
    resource_type: 'raw',
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) {
    throw new Error(`Failed to download encrypted backup object (${res.status}).`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function discoverBackupsInCloudinary({ dbName }) {
  const prefix = `${getDbFolderPrefix(dbName)}/backups/`;
  const resources = await listBackupResources(prefix);
  const manifests = resources
    .filter((r) => String(r.public_id || '').endsWith('/manifest.enc'))
    .map((r) => {
      const parts = String(r.public_id).split('/');
      const backupId = parts.length >= 2 ? parts[parts.length - 2] : '';
      return {
        backupId,
        manifestPublicId: r.public_id,
        createdAt: r.created_at || '',
        bytes: r.bytes || 0,
      };
    })
    .sort((a, b) => b.backupId.localeCompare(a.backupId));
  return manifests;
}

export async function fetchAndDecryptManifest({ manifestPublicId, keyBuf }) {
  const encBuf = await downloadEncryptedRaw(manifestPublicId);
  const gzBuf = decryptBackupBuffer(encBuf, keyBuf);
  const jsonBuf = zlib.gunzipSync(gzBuf);
  return JSON.parse(jsonBuf.toString('utf8'));
}

export async function downloadAndVerifyBackupChunk({ chunk, keyBuf }) {
  const encBuf = await downloadEncryptedRaw(chunk.publicId);
  const actualSha = crypto.createHash('sha256').update(encBuf).digest('hex');
  if (chunk.sha256 && actualSha !== chunk.sha256) {
    throw new Error(`SHA-256 mismatch on chunk ${chunk.partIndex} (${chunk.publicId}).`);
  }
  return decryptBackupBuffer(encBuf, keyBuf);
}

async function acquireBackupLock() {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  try {
    await Counter.create({
      key: LOCK_KEY,
      value: 1,
      expiresAt: new Date(now.getTime() + STALE_LOCK_MS),
    });
    return true;
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const replaced = await Counter.findOneAndUpdate(
      { key: LOCK_KEY, updatedAt: { $lt: staleBefore } },
      { $set: { value: 1, expiresAt: new Date(now.getTime() + STALE_LOCK_MS) } },
      { returnDocument: 'after' }
    ).lean();
    return Boolean(replaced);
  }
}

async function releaseBackupLock() {
  try {
    await Counter.deleteOne({ key: LOCK_KEY });
  } catch {
    // Non-fatal
  }
}

async function notifyAdminsBackupFailure({ backupId, errorMessage }) {
  const admins = await User.find({ role: 'admin', status: 'active' })
    .select('_id email name notificationPrefs')
    .lean();
  for (const admin of admins) {
    try {
      await notifyUserWithPrefs({
        user: admin,
        type: 'system_backup_failed',
        title: `Database backup failed (${backupId})`,
        body: `Automatic encrypted backup failed: ${errorMessage.slice(0, 180)}`,
        link: '/admin/backups',
        dedupeKey: `backup_fail:${backupId}:${admin._id}`,
      });
    } catch {
      // Never crash backup cleanup on notification error
    }
  }
}

function makeBackupId(now) {
  const iso = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const rand = crypto.randomBytes(2).toString('hex');
  return `bk_${iso}_${rand}`;
}

/**
 * Streams collections as EJSON NDJSON through gzip -> rolling AES-256-GCM chunks
 * so even large dumps stay low-memory. Attempts MongoDB `snapshot` readConcern
 * transaction first (Requirement #9), falling back cleanly if unsupported.
 */
async function dumpAndUploadChunks({
  db,
  folder,
  keyBuf,
  chunkPlainBytes = DEFAULT_CHUNK_PLAIN_BYTES,
}) {
  const collectionsMeta = [];
  let documentCount = 0;
  let rawBytes = 0;
  let compressedBytes = 0;
  let encryptedBytes = 0;
  const chunks = [];
  const uploadedPublicIds = [];

  let snapshotMode = 'sequential_fallback';
  let snapshotNote = '';
  let session = null;

  try {
    // listCollections() and listIndexes() are metadata commands disallowed inside
    // MongoDB transactions, so collect schema metadata first, then open a `snapshot`
    // read-only transaction strictly for consistent document reads (Requirement #9).
    const colInfos = (await db.listCollections({}).toArray())
      .filter((c) => !String(c.name).startsWith('system.') && c.name !== 'backups')
      .sort((a, b) => a.name.localeCompare(b.name));

    const indexesMap = new Map();
    for (const info of colInfos) {
      indexesMap.set(info.name, await db.collection(info.name).indexes());
    }

    const candidateSession = db.client.startSession();
    try {
      candidateSession.startTransaction({ readConcern: { level: 'snapshot' } });
      if (colInfos.length > 0) {
        await db.collection(colInfos[0].name).findOne({}, { session: candidateSession, projection: { _id: 1 } });
      }
      session = candidateSession;
      snapshotMode = 'snapshot';
      snapshotNote = 'Consistent MongoDB snapshot read transaction used for document reads.';
    } catch (err) {
      try {
        if (candidateSession.inTransaction()) await candidateSession.abortTransaction();
      } catch {
        // Ignore abort errors on unsupported snapshot
      }
      await candidateSession.endSession();
      snapshotMode = 'sequential_fallback';
      snapshotNote = `Snapshot read unavailable (${err?.message || 'unsupported'}); used sequential cursor reads.`;
    }

    const gzip = zlib.createGzip({ level: 6 });
    let pendingCompressed = [];
    let pendingLen = 0;
    let streamError = null;
    let uploadChain = Promise.resolve();

    const flushChunk = async (force = false) => {
      while (pendingLen >= chunkPlainBytes || (force && pendingLen > 0)) {
        const joined = Buffer.concat(pendingCompressed);
        const takeSize = force && joined.length <= chunkPlainBytes ? joined.length : chunkPlainBytes;
        const slice = joined.subarray(0, takeSize);
        const leftover = joined.subarray(takeSize);
        pendingCompressed = leftover.length > 0 ? [leftover] : [];
        pendingLen = leftover.length;

        const partIndex = chunks.length + 1;
        const publicId = `part_${String(partIndex).padStart(3, '0')}.enc`;
        const encBuf = encryptBackupBuffer(slice, keyBuf);
        compressedBytes += slice.length;
        encryptedBytes += encBuf.length;

        const uploaded = await uploadEncryptedRaw({ buffer: encBuf, folder, publicId });
        uploadedPublicIds.push(uploaded.publicId);
        chunks.push({
          partIndex,
          publicId: uploaded.publicId,
          bytes: uploaded.bytes,
          sha256: uploaded.sha256,
        });
      }
    };

    const gzipDone = new Promise((resolve, reject) => {
      gzip.on('data', (buf) => {
        pendingCompressed.push(buf);
        pendingLen += buf.length;
        if (pendingLen >= chunkPlainBytes) {
          gzip.pause();
          uploadChain = uploadChain
            .then(() => flushChunk(false))
            .then(() => gzip.resume())
            .catch((err) => {
              streamError = err;
              gzip.destroy(err);
            });
        }
      });
      gzip.on('end', () => {
        uploadChain
          .then(() => flushChunk(true))
          .then(resolve)
          .catch(reject);
      });
      gzip.on('error', reject);
    });

    const writeLine = async (obj) => {
      if (streamError) throw streamError;
      const line = `${EJSON.stringify(obj, { relaxed: false })}\n`;
      rawBytes += Buffer.byteLength(line, 'utf8');
      if (!gzip.write(line)) {
        await new Promise((res) => gzip.once('drain', res));
      }
    };

    await writeLine({
      t: 'header',
      version: 1,
      dbName: db.databaseName,
      createdAt: getNow().toISOString(),
      snapshotMode,
    });

    for (const info of colInfos) {
      const col = db.collection(info.name);
      const indexes = indexesMap.get(info.name) || [];
      let colDocs = 0;

      await writeLine({
        t: 'col',
        name: info.name,
        indexes: indexes.filter((idx) => idx.name !== '_id_'),
      });

      const cursor = col.find({}, { ...(session ? { session } : {}), batchSize: 200 });
      for await (const doc of cursor) {
        await writeLine({ t: 'doc', col: info.name, d: doc });
        colDocs += 1;
        documentCount += 1;
      }

      collectionsMeta.push({
        name: info.name,
        documentCount: colDocs,
        indexCount: indexes.length,
      });
    }

    gzip.end();
    await gzipDone;

    if (session) {
      try {
        await session.commitTransaction();
      } catch {
        // Read-only transaction commit failure is harmless after full read
      }
      await session.endSession();
      session = null;
    }

    return {
      collectionsMeta,
      documentCount,
      rawBytes,
      compressedBytes,
      encryptedBytes,
      chunks,
      uploadedPublicIds,
      snapshotMode,
      snapshotNote,
    };
  } catch (err) {
    if (session) {
      try {
        if (session.inTransaction()) await session.abortTransaction();
      } catch {
        // Ignore
      }
      await session.endSession();
    }
    // Attach partial uploaded publicIds so caller cleans them up cleanly.
    err.uploadedPublicIds = uploadedPublicIds;
    throw err;
  }
}

export async function pruneOldBackups({ retentionCount, dbName }) {
  const keep = Math.max(1, Number(retentionCount || getEnv().BACKUP_RETENTION_COUNT || 7));
  const successes = await Backup.find({ dbName, status: 'success' })
    .sort({ startedAt: -1 })
    .lean();
  const toPrune = successes.slice(keep);
  let prunedCount = 0;

  for (const bk of toPrune) {
    for (const chunk of bk.chunks || []) {
      await deleteEncryptedRaw(chunk.publicId, dbName);
    }
    if (bk.manifestPublicId) {
      await deleteEncryptedRaw(bk.manifestPublicId, dbName);
    }
    await Backup.updateOne(
      { _id: bk._id },
      { $set: { status: 'pruned', prunedAt: getNow() } }
    );
    prunedCount += 1;
  }

  return prunedCount;
}

/**
 * Runs one full compressed, AES-256-GCM encrypted backup to private Cloudinary `raw/authenticated`.
 * Uploads an encrypted `manifest.enc` alongside the chunks so restore works even if the DB is lost!
 */
export async function runDatabaseBackup({
  trigger = 'scheduled',
  actorId = null,
  chunkPlainBytes = DEFAULT_CHUNK_PLAIN_BYTES,
  retentionCount,
  keyHexOverride,
  forceRun = false,
} = {}) {
  const env = getEnv();
  if (!forceRun && !env.BACKUP_ENABLED) {
    return { skipped: true, reason: 'backup_disabled' };
  }

  const startedAt = getNow();
  const dayIST = getTodayIST();
  const dbName = mongoose.connection.name;
  const backupId = makeBackupId(startedAt);
  const folder = getBackupFolder(backupId, dbName);

  const locked = await acquireBackupLock();
  if (!locked) {
    throw new AppError('Another backup is already running. Try again shortly.', {
      statusCode: 409,
      code: 'BACKUP_ALREADY_RUNNING',
    });
  }

  let record = null;
  let uploadedPublicIds = [];

  try {
    const keyBuf = getBackupKeyBuffer(keyHexOverride);
    const keyFingerprint = getKeyFingerprint(keyBuf);

    record = await Backup.create({
      backupId,
      dbName,
      trigger,
      status: 'running',
      dayIST,
      startedAt,
      keyFingerprint,
      triggeredBy: actorId || null,
    });

    const result = await dumpAndUploadChunks({
      db: mongoose.connection.db,
      folder,
      keyBuf,
      chunkPlainBytes,
    });
    uploadedPublicIds = result.uploadedPublicIds;

    // Requirement #7: Upload encrypted manifest.enc so restore works with ONLY Cloudinary + key!
    const manifestObj = {
      version: 1,
      backupId,
      dbName,
      createdAt: startedAt.toISOString(),
      dayIST,
      snapshotMode: result.snapshotMode,
      snapshotNote: result.snapshotNote,
      keyFingerprint,
      collections: result.collectionsMeta,
      documentCount: result.documentCount,
      rawBytes: result.rawBytes,
      compressedBytes: result.compressedBytes,
      encryptedBytes: result.encryptedBytes,
      chunks: result.chunks,
    };
    const manifestGz = zlib.gzipSync(Buffer.from(JSON.stringify(manifestObj), 'utf8'));
    const manifestEnc = encryptBackupBuffer(manifestGz, keyBuf);
    const manifestUpload = await uploadEncryptedRaw({
      buffer: manifestEnc,
      folder,
      publicId: 'manifest.enc',
    });
    uploadedPublicIds.push(manifestUpload.publicId);

    const finishedAt = getNow();
    const updated = await Backup.findByIdAndUpdate(
      record._id,
      {
        $set: {
          status: 'success',
          finishedAt,
          durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
          snapshotMode: result.snapshotMode,
          snapshotNote: result.snapshotNote,
          collectionCount: result.collectionsMeta.length,
          documentCount: result.documentCount,
          rawBytes: result.rawBytes,
          compressedBytes: result.compressedBytes,
          encryptedBytes: result.encryptedBytes,
          chunkCount: result.chunks.length,
          chunks: result.chunks,
          manifestPublicId: manifestUpload.publicId,
          manifestSha256: manifestUpload.sha256,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    // Only prune older backups AFTER the new backup succeeds!
    const prunedCount = await pruneOldBackups({ retentionCount, dbName });

    if (actorId) {
      await recordActivity({
        actorId,
        action: 'backup.success',
        entity: 'backups',
        entityId: record._id,
        after: {
          backupId,
          trigger,
          documentCount: result.documentCount,
          encryptedBytes: result.encryptedBytes,
          chunkCount: result.chunks.length,
          snapshotMode: result.snapshotMode,
          prunedCount,
        },
      });
    }

    return { backup: serializeBackup(updated), prunedCount };
  } catch (err) {
    const partial = Array.isArray(err?.uploadedPublicIds)
      ? [...err.uploadedPublicIds, ...uploadedPublicIds]
      : uploadedPublicIds;
    const uniquePartial = [...new Set(partial)];
    for (const pid of uniquePartial) {
      await deleteEncryptedRaw(pid, dbName);
    }

    const safeMessage = String(err?.message || 'Backup failed').slice(0, 300);
    const finishedAt = getNow();

    if (record?._id) {
      await Backup.updateOne(
        { _id: record._id },
        {
          $set: {
            status: 'failed',
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: safeMessage,
          },
        }
      );
    } else {
      await Backup.create({
        backupId,
        dbName,
        trigger,
        status: 'failed',
        dayIST,
        startedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
        error: safeMessage,
        triggeredBy: actorId || null,
      });
    }

    await notifyAdminsBackupFailure({ backupId, errorMessage: safeMessage });
    throw err;
  } finally {
    await releaseBackupLock();
  }
}

export function serializeBackup(b) {
  if (!b) return null;
  return {
    id: String(b._id),
    backupId: b.backupId,
    dbName: b.dbName,
    trigger: b.trigger,
    status: b.status,
    dayIST: b.dayIST,
    startedAt: b.startedAt,
    finishedAt: b.finishedAt || null,
    durationMs: b.durationMs || 0,
    snapshotMode: b.snapshotMode || 'sequential_fallback',
    snapshotNote: b.snapshotNote || '',
    collectionCount: b.collectionCount || 0,
    documentCount: b.documentCount || 0,
    rawBytes: b.rawBytes || 0,
    compressedBytes: b.compressedBytes || 0,
    encryptedBytes: b.encryptedBytes || 0,
    chunkCount: b.chunkCount || 0,
    keyFingerprint: b.keyFingerprint || '',
    error: b.error || '',
    prunedAt: b.prunedAt || null,
    createdAt: b.createdAt,
  };
}

export async function getBackupStatusOverview({ limit = 20 } = {}) {
  const env = getEnv();
  const rows = await Backup.find({}).sort({ startedAt: -1 }).limit(limit).lean();
  const lastSuccess = rows.find((r) => r.status === 'success') || null;
  const lastFailure = rows.find((r) => r.status === 'failed') || null;
  const keyConfigured = Boolean(
    env.BACKUP_ENCRYPTION_KEY && /^[0-9a-fA-F]{64}$/.test(env.BACKUP_ENCRYPTION_KEY)
  );
  const keyFingerprint = keyConfigured
    ? getKeyFingerprint(Buffer.from(env.BACKUP_ENCRYPTION_KEY, 'hex'))
    : '';

  return {
    config: {
      enabled: Boolean(env.BACKUP_ENABLED),
      keyConfigured,
      keyFingerprint,
      retentionCount: env.BACKUP_RETENTION_COUNT || 7,
      storage: 'Cloudinary private authenticated raw (8 MB chunks + encrypted manifest)',
      dbFolder: `${getDbFolderPrefix()}/backups/`,
      notBackedUp:
        'Cloudinary uploaded files (avatars, student documents, syllabus/unit PDFs, subject books, study materials, submissions, question images, doubt/chat files, institute logo). Only MongoDB metadata is backed up.',
      keyLossWarning:
        'If BACKUP_ENCRYPTION_KEY is lost, all existing encrypted backups become permanently unreadable and unrecoverable.',
    },
    lastSuccessAt: lastSuccess?.finishedAt || null,
    lastFailure: lastFailure
      ? {
          backupId: lastFailure.backupId,
          startedAt: lastFailure.startedAt,
          error: lastFailure.error,
        }
      : null,
    backups: rows.map(serializeBackup),
  };
}

export async function getBackupById(id) {
  const doc = await Backup.findById(id).lean();
  if (!doc) {
    throw new AppError('Backup record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return serializeBackup(doc);
}
