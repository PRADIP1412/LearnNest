import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { parse } from 'csv-parse/sync';
import { v2 as cloudinary } from 'cloudinary';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { getDbFolderPrefix } from '../src/utils/cloudinary.js';
import { normalizeDisplayName } from '../src/utils/academics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const MAX_PDF_BYTES = 10 * 1024 * 1024;

function parseArgs(argv = []) {
  const opts = {
    dryRun: false,
    medium: '',
    standard: '',
    subject: '',
    concurrency: 3,
    limit: 0,
    csvPath: path.join(REPO_ROOT, 'content/FILE_INDEX.csv'),
    contentRoot: path.join(REPO_ROOT, 'content'),
    db: 'main', // 'main' | 'test'
  };
  for (const raw of argv) {
    if (raw === '--dry-run') opts.dryRun = true;
    else if (raw.startsWith('--medium=')) opts.medium = raw.slice(9).trim();
    else if (raw.startsWith('--standard=')) opts.standard = raw.slice(11).trim();
    else if (raw.startsWith('--subject=')) opts.subject = raw.slice(10).trim();
    else if (raw.startsWith('--concurrency=')) opts.concurrency = Math.max(1, Math.min(8, Number(raw.slice(14)) || 3));
    else if (raw.startsWith('--limit=')) opts.limit = Math.max(0, Number(raw.slice(8)) || 0);
    else if (raw.startsWith('--csv=')) opts.csvPath = path.resolve(raw.slice(6));
    else if (raw.startsWith('--content-root=')) opts.contentRoot = path.resolve(raw.slice(15));
    else if (raw.startsWith('--db=')) opts.db = raw.slice(5).trim();
  }
  return opts;
}

/**
 * Addition #3: Separate progress state file per database (`tmp/import-state-<dbName>.json`).
 */
export function getImportStatePath(dbName, baseDir = path.join(REPO_ROOT, 'tmp')) {
  const safe = String(dbName || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(baseDir, `import-state-${safe}.json`);
}

function loadState(statePath) {
  try {
    if (!fs.existsSync(statePath)) return { files: {} };
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return parsed && typeof parsed.files === 'object' ? parsed : { files: {} };
  } catch {
    return { files: {} };
  }
}

function saveState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

function parseUnitNumber(fileName) {
  const m = String(fileName || '').match(/unit\s*(\d+)/i);
  return m ? Number.parseInt(m[1], 10) : null;
}

function isPdfBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 5 && buf.subarray(0, 1024).toString('latin1').includes('%PDF-');
}

async function defaultUploadPrivatePdf({ fullPath, folder, publicId }) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  const res = await cloudinary.uploader.upload(fullPath, {
    folder,
    public_id: publicId,
    resource_type: 'raw',
    type: 'authenticated',
    overwrite: true,
  });
  return {
    url: `authenticated://raw/${res.public_id}`,
    publicId: res.public_id,
    type: 'application/pdf',
    name: path.basename(fullPath),
    size: Number(res.bytes || fs.statSync(fullPath).size),
  };
}

/**
 * Core import engine (exported so integration tests can pass mock uploader + temp CSV/PDFs).
 * Guarantees:
 * - Dry run writes nothing to DB or Cloudinary.
 * - Resumable & separate progress state per database.
 * - Idempotent: never duplicates courses, subjects, units, topics, or books on rerun.
 * - Never overwrites admin-edited unit titles, topics, or book titles.
 * - Never removes existing units or topics in use.
 */
export async function runLibraryImport({
  csvPath,
  contentRoot,
  dryRun = false,
  medium = '',
  standard = '',
  subject = '',
  concurrency = 3,
  limit = 0,
  stateDir = path.join(REPO_ROOT, 'tmp'),
  uploadFn = defaultUploadPrivatePdf,
} = {}) {
  const dbName = mongoose.connection?.name || 'default';
  const dbRoot = getDbFolderPrefix(dbName);
  const statePath = getImportStatePath(dbName, stateDir);
  const state = loadState(statePath);

  const csvRaw = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '');
  let rows = parse(csvRaw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  if (medium) {
    rows = rows.filter((r) => r.Medium.toLowerCase() === medium.toLowerCase());
  }
  if (standard) {
    rows = rows.filter((r) => r.Standard.toLowerCase() === standard.toLowerCase());
  }
  if (subject) {
    rows = rows.filter((r) => r.Subject.toLowerCase() === subject.toLowerCase());
  }
  if (limit > 0) {
    rows = rows.slice(0, limit);
  }

  const report = {
    db: dbName,
    dbFolderPrefix: dbRoot,
    stateFile: path.basename(statePath),
    dryRun,
    rowsMatched: rows.length,
    coursesSeen: 0,
    coursesCreated: 0,
    subjectsSeen: 0,
    subjectsCreated: 0,
    unitsCreated: 0,
    unitsSkippedExisting: 0,
    booksCreated: 0,
    booksSkippedExisting: 0,
    uploaded: 0,
    skippedUnchanged: 0,
    failed: [],
  };

  const courseKeys = new Set();
  const subjectKeys = new Set();
  const courseCache = new Map();
  const subjectCache = new Map();

  // Validate rows first
  const validRows = [];
  for (const r of rows) {
    const rel = String(r['Relative File Path'] || '').replace(/\\/g, '/');
    const fullPath = path.join(contentRoot, rel);
    if (!fs.existsSync(fullPath)) {
      report.failed.push({ rel, reason: 'missing_file' });
      continue;
    }
    const stat = fs.statSync(fullPath);
    if (stat.size <= 0 || stat.size > MAX_PDF_BYTES) {
      report.failed.push({ rel, reason: stat.size <= 0 ? 'empty_file' : 'over_10mb' });
      continue;
    }
    const buf = fs.readFileSync(fullPath);
    if (!isPdfBuffer(buf)) {
      report.failed.push({ rel, reason: 'invalid_pdf_header' });
      continue;
    }
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const cMed = normalizeDisplayName(r.Medium) === 'Gujarati' ? 'Gujarati' : 'English';
    const cName = normalizeDisplayName(r.Standard);
    const cStream = normalizeDisplayName(r.Stream || '');
    const sName = normalizeDisplayName(r.Subject);
    courseKeys.add(`${cMed}|${cName}|${cStream}`);
    subjectKeys.add(`${cMed}|${cName}|${cStream}|${sName}`);
    validRows.push({
      rel,
      fullPath,
      sha256,
      bytes: stat.size,
      medium: cMed,
      standard: cName,
      stream: cStream,
      subjectName: sName,
      materialType: normalizeDisplayName(r['Material Type']),
      fileName: normalizeDisplayName(r['File Name']),
    });
  }

  report.coursesSeen = courseKeys.size;
  report.subjectsSeen = subjectKeys.size;

  if (dryRun) {
    report.wouldUpload = validRows.filter((r) => state.files[r.rel]?.sha256 !== r.sha256).length;
    return report;
  }

  async function ensureCourse(row) {
    const key = `${row.medium}|${row.standard.toLowerCase()}|${row.stream.toLowerCase()}`;
    if (courseCache.has(key)) return courseCache.get(key);
    const promise = (async () => {
      let doc = await Course.findOne({ name: row.standard, stream: row.stream, medium: row.medium })
        .collation({ locale: 'en', strength: 2 })
        .lean();
      if (!doc) {
        try {
          const created = await Course.create({
            name: row.standard,
            stream: row.stream,
            medium: row.medium,
            status: 'active',
          });
          doc = created.toObject();
          report.coursesCreated += 1;
        } catch (err) {
          if (err?.code !== 11000) throw err;
          doc = await Course.findOne({ name: row.standard, stream: row.stream, medium: row.medium })
            .collation({ locale: 'en', strength: 2 })
            .lean();
          if (!doc) throw err;
        }
      }
      return doc;
    })();
    courseCache.set(key, promise);
    try {
      return await promise;
    } catch (err) {
      courseCache.delete(key);
      throw err;
    }
  }

  async function ensureSubject(courseDoc, row) {
    const key = `${String(courseDoc._id)}|${row.subjectName.toLowerCase()}`;
    if (subjectCache.has(key)) return subjectCache.get(key);
    const promise = (async () => {
      let doc = await Subject.findOne({ courseId: courseDoc._id, name: row.subjectName })
        .collation({ locale: 'en', strength: 2 })
        .lean();
      if (!doc) {
        try {
          const created = await Subject.create({
            courseId: courseDoc._id,
            name: row.subjectName,
            units: [],
            books: [],
            syllabus: { version: 0, file: null, uploadedAt: null, uploadedBy: null },
            revision: 0,
            status: 'active',
          });
          doc = created.toObject();
          report.subjectsCreated += 1;
        } catch (err) {
          if (err?.code !== 11000) throw err;
          doc = await Subject.findOne({ courseId: courseDoc._id, name: row.subjectName })
            .collation({ locale: 'en', strength: 2 })
            .lean();
          if (!doc) throw err;
        }
      }
      return doc;
    })();
    subjectCache.set(key, promise);
    try {
      return await promise;
    } catch (err) {
      subjectCache.delete(key);
      throw err;
    }
  }

  // Group by subject so concurrent uploads never race on the same Subject document!
  const bySubject = new Map();
  for (const r of validRows) {
    const k = `${r.medium}|${r.standard}|${r.stream}|${r.subjectName}`;
    if (!bySubject.has(k)) bySubject.set(k, []);
    bySubject.get(k).push(r);
  }

  const subjectGroups = [...bySubject.values()];
  let cursor = 0;

  async function worker() {
    while (cursor < subjectGroups.length) {
      const myIndex = cursor;
      cursor += 1;
      const group = subjectGroups[myIndex];
      if (!group?.length) continue;

      const courseDoc = await ensureCourse(group[0]);
      const subjectDoc = await ensureSubject(courseDoc, group[0]);

      // Reload fresh units/books so admin edits are always respected!
      const fresh = await Subject.findById(subjectDoc._id).lean();
      let dirty = false;
      const units = [...(fresh.units || [])];
      const books = [...(fresh.books || [])];

      for (const row of group) {
        try {
          if (row.materialType === 'Book') {
            const existingBookIdx = books.findIndex(
              (b) => b.file?.name === row.fileName || b.title.toLowerCase() === row.subjectName.toLowerCase()
            );
            const stateEntry = state.files[row.rel];
            if (existingBookIdx >= 0 && stateEntry?.sha256 === row.sha256) {
              report.skippedUnchanged += 1;
              continue;
            }
            if (existingBookIdx >= 0 && books[existingBookIdx].file?.publicId) {
              // Keep existing admin-edited title & file if already imported
              report.booksSkippedExisting += 1;
              continue;
            }
            const folder = `${dbRoot}/books/${String(fresh._id)}`;
            const publicId = `book_${row.sha256.slice(0, 12)}.pdf`;
            const uploaded = await uploadFn({ fullPath: row.fullPath, folder, publicId });
            uploaded.name = row.fileName;
            books.push({
              _id: new mongoose.Types.ObjectId(),
              title: `${row.subjectName} Textbook`,
              file: uploaded,
              uploadedAt: new Date(),
            });
            dirty = true;
            report.booksCreated += 1;
            report.uploaded += 1;
            state.files[row.rel] = { sha256: row.sha256, publicId: uploaded.publicId, kind: 'book', updatedAt: new Date().toISOString() };
          } else {
            // Unit syllabus PDF (`Unit n.pdf`)
            const unitNum = parseUnitNumber(row.fileName);
            const defaultTitle = unitNum ? `Unit ${unitNum}` : path.basename(row.fileName, '.pdf');
            const order = unitNum ? unitNum - 1 : units.length;

            // Match existing unit by order (if unitNum known) or exact title (`Unit n`), NEVER overwriting admin edits!
            const existingUnitIdx = units.findIndex((u) => {
              if (u.file?.name === row.fileName) return true;
              if (u.title.toLowerCase() === defaultTitle.toLowerCase()) return true;
              if (unitNum && (u.order === order)) return true;
              return false;
            });

            const stateEntry = state.files[row.rel];
            if (existingUnitIdx >= 0 && units[existingUnitIdx].file?.publicId && stateEntry?.sha256 === row.sha256) {
              report.skippedUnchanged += 1;
              continue;
            }

            const folder = `${dbRoot}/syllabus-units/${String(fresh._id)}`;
            const publicId = `unit_${unitNum || order}_${row.sha256.slice(0, 12)}.pdf`;
            const uploaded = await uploadFn({ fullPath: row.fullPath, folder, publicId });
            uploaded.name = row.fileName;

            if (existingUnitIdx >= 0) {
              // Attach PDF ONLY — preserve admin-edited title AND all existing topics (including in-use ones)!
              if (!units[existingUnitIdx].file?.publicId) {
                units[existingUnitIdx] = { ...units[existingUnitIdx], file: uploaded };
                dirty = true;
              } else {
                report.unitsSkippedExisting += 1;
              }
              if (!(units[existingUnitIdx].topics || []).length) {
                units[existingUnitIdx].topics = [
                  { _id: new mongoose.Types.ObjectId(), name: defaultTitle, order: 0, estimatedClasses: 1, status: 'active' },
                ];
                dirty = true;
              }
            } else {
              units.push({
                _id: new mongoose.Types.ObjectId(),
                title: defaultTitle,
                order,
                file: uploaded,
                status: 'active',
                topics: [
                  { _id: new mongoose.Types.ObjectId(), name: defaultTitle, order: 0, estimatedClasses: 1, status: 'active' },
                ],
              });
              dirty = true;
              report.unitsCreated += 1;
            }
            report.uploaded += 1;
            state.files[row.rel] = { sha256: row.sha256, publicId: uploaded.publicId, kind: 'unit', updatedAt: new Date().toISOString() };
          }
        } catch (err) {
          report.failed.push({ rel: row.rel, reason: String(err?.message || err).slice(0, 160) });
        }
      }

      if (dirty) {
        units.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        await Subject.updateOne(
          { _id: fresh._id },
          {
            $set: {
              units,
              books,
              ...(fresh.syllabus?.version === 0 && units.length > 0 ? { 'syllabus.version': 1, 'syllabus.uploadedAt': new Date() } : {}),
            },
          }
        );
      }
      saveState(statePath, state);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, subjectGroups.length || 1) }, () => worker());
  await Promise.all(workers);
  saveState(statePath, state);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const uri = opts.db === 'test' ? process.env.MONGODB_URI_TEST : process.env.MONGODB_URI;
  if (!uri) {
    console.error('MongoDB URI missing for --db=' + opts.db);
    process.exit(1);
  }
  await connectDB(uri);
  const report = await runLibraryImport(opts);
  console.log(JSON.stringify(report, null, 2));
  await disconnectDB();
}
