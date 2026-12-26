const DB_NAME = 'learnnest_teacher_recordings';
const DB_VERSION = 1;
const PARTS_STORE = 'parts';
const CHUNKS_STORE = 'chunks';

export function isRecordingStorageSupported() {
  return typeof indexedDB !== 'undefined' && typeof MediaRecorder !== 'undefined';
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PARTS_STORE)) {
        const parts = db.createObjectStore(PARTS_STORE, { keyPath: 'partId' });
        parts.createIndex('ownerUserId', 'ownerUserId', { unique: false });
        parts.createIndex('lectureId', 'lectureId', { unique: false });
      }
      if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
        const chunks = db.createObjectStore(CHUNKS_STORE, { autoIncrement: true });
        chunks.createIndex('partId', 'partId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local recording storage.'));
  });
}

function sanitizeFilenamePart(str) {
  return String(str || 'class')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'class';
}

export function buildRecordingFilename({ batchName, subjectName, date, partNumber }) {
  const b = sanitizeFilenamePart(batchName);
  const s = sanitizeFilenamePart(subjectName);
  const d = sanitizeFilenamePart(date);
  return `${b}-${s}-${d}-part${partNumber}.webm`;
}

export async function estimateStorageStatus() {
  try {
    if (!navigator.storage?.estimate) {
      return { supported: false, low: false, freeMB: null, usageMB: null, quotaMB: null };
    }
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const freeMB = Math.max(0, (quota - usage) / (1024 * 1024));
    const usageMB = usage / (1024 * 1024);
    const quotaMB = quota / (1024 * 1024);
    // Warn if less than 250 MB free (roughly 1 hour of lecture recording)
    return {
      supported: true,
      low: quota > 0 && freeMB < 250,
      freeMB: Math.round(freeMB),
      usageMB: Math.round(usageMB),
      quotaMB: Math.round(quotaMB),
    };
  } catch {
    return { supported: false, low: false, freeMB: null, usageMB: null, quotaMB: null };
  }
}

export async function createRecordingPartMeta(meta) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PARTS_STORE, 'readwrite');
    tx.objectStore(PARTS_STORE).put({
      ...meta,
      sizeBytes: 0,
      durationSec: 0,
      complete: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    tx.oncomplete = () => {
      db.close();
      resolve(meta);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Could not save recording metadata.'));
    };
  });
}

export async function appendRecordingChunk({ partId, blob, seq, elapsedSec }) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([CHUNKS_STORE, PARTS_STORE], 'readwrite');
    tx.objectStore(CHUNKS_STORE).add({ partId, seq, blob, size: blob.size });
    const partsStore = tx.objectStore(PARTS_STORE);
    const getReq = partsStore.get(partId);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (existing) {
        partsStore.put({
          ...existing,
          sizeBytes: (existing.sizeBytes || 0) + blob.size,
          durationSec: Math.max(existing.durationSec || 0, Math.round(elapsedSec || 0)),
          updatedAt: Date.now(),
        });
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Storage full or write failed.'));
    };
  });
}

export async function finalizeRecordingPart({ partId, durationSec, mimeType }) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PARTS_STORE, 'readwrite');
    const store = tx.objectStore(PARTS_STORE);
    const req = store.get(partId);
    req.onsuccess = () => {
      const rec = req.result;
      if (rec) {
        store.put({
          ...rec,
          complete: true,
          durationSec: Math.max(rec.durationSec || 0, Math.round(durationSec || 0)),
          mimeType: mimeType || rec.mimeType || 'video/webm',
          updatedAt: Date.now(),
        });
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Could not finalize recording.'));
    };
  });
}

/**
 * Returns ONLY parts belonging to `ownerUserId` (strict privacy on shared computers).
 * Never deleted on logout — persists until teacher explicitly confirms deletion.
 */
export async function listRecordingPartsForOwner(ownerUserId, lectureId = null) {
  if (!ownerUserId || typeof indexedDB === 'undefined') return [];
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PARTS_STORE, 'readonly');
    const idx = tx.objectStore(PARTS_STORE).index('ownerUserId');
    const req = idx.getAll(String(ownerUserId));
    req.onsuccess = () => {
      const all = (req.result || []).filter((p) => (!lectureId ? true : p.lectureId === String(lectureId)));
      all.sort((a, b) => a.createdAt - b.createdAt);
      db.close();
      resolve(all);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Could not read saved recordings.'));
    };
  });
}

export async function getRecordingBlobForOwner(ownerUserId, partId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PARTS_STORE, CHUNKS_STORE], 'readonly');
    const partReq = tx.objectStore(PARTS_STORE).get(partId);
    partReq.onsuccess = () => {
      const meta = partReq.result;
      if (!meta || meta.ownerUserId !== String(ownerUserId)) {
        db.close();
        reject(new Error('Recording not found for this account.'));
        return;
      }
      const chunksReq = tx.objectStore(CHUNKS_STORE).index('partId').getAll(partId);
      chunksReq.onsuccess = () => {
        const list = (chunksReq.result || []).sort((a, b) => a.seq - b.seq);
        const blob = new Blob(
          list.map((c) => c.blob),
          { type: meta.mimeType || 'video/webm' }
        );
        db.close();
        resolve({ meta, blob });
      };
      chunksReq.onerror = () => {
        db.close();
        reject(chunksReq.error);
      };
    };
    partReq.onerror = () => {
      db.close();
      reject(partReq.error);
    };
  });
}

export async function deleteRecordingPartForOwner(ownerUserId, partId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PARTS_STORE, CHUNKS_STORE], 'readwrite');
    const partsStore = tx.objectStore(PARTS_STORE);
    const partReq = partsStore.get(partId);
    partReq.onsuccess = () => {
      const meta = partReq.result;
      if (!meta || meta.ownerUserId !== String(ownerUserId)) return;
      partsStore.delete(partId);
      const chunksStore = tx.objectStore(CHUNKS_STORE);
      const cursorReq = chunksStore.index('partId').openCursor(IDBKeyRange.only(partId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Could not delete recording.'));
    };
  });
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
