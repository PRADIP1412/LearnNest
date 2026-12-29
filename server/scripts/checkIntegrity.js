import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

/**
 * HARD WRITE-BLOCK (Section 8.1 #5):
 * Structurally prevents ANY write operation from ever executing inside this script.
 * Overrides MongoDB driver Collection.prototype write methods to throw immediately.
 */
const BLOCKED_WRITE_METHODS = [
  'insertOne',
  'insertMany',
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'bulkWrite',
  'drop',
  'dropIndex',
  'dropIndexes',
  'createIndex',
  'createIndexes',
  'rename',
];

function installReadOnlyLock() {
  const ColProto = mongoose.mongo.Collection.prototype;
  for (const method of BLOCKED_WRITE_METHODS) {
    ColProto[method] = function blockedWrite() {
      throw new Error(`READ_ONLY_INTEGRITY_LOCK: blocked attempt to call ${method}() on ${this.collectionName}`);
    };
  }
  const DbProto = mongoose.mongo.Db.prototype;
  for (const method of ['createCollection', 'dropCollection', 'dropDatabase']) {
    DbProto[method] = function blockedDbWrite() {
      throw new Error(`READ_ONLY_INTEGRITY_LOCK: blocked attempt to call db.${method}()`);
    };
  }
}

function getTargetUri(targetArg) {
  const mainUri = process.env.MONGODB_URI;
  if (!mainUri) throw new Error('MONGODB_URI missing');
  if (targetArg === 'learnnest' || !targetArg) return { uri: mainUri, dbName: 'learnnest' };
  const parsed = mainUri.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)\/[^?]*(\?.*)?$/i);
  if (!parsed) throw new Error('Invalid MONGODB_URI format');
  return {
    uri: `${parsed[1]}/${targetArg}${parsed[2] || ''}`,
    dbName: targetArg,
  };
}

async function runCheck(targetName) {
  const { uri, dbName } = getTargetUri(targetName);
  const conn = await mongoose.createConnection(uri, { readPreference: 'secondaryPreferred' }).asPromise();
  const db = conn.db;

  const col = (name) => db.collection(name);
  const [
    users,
    courses,
    subjects,
    batches,
    enrollments,
    lectures,
    attendance,
    invoices,
    payments,
    doubts,
  ] = await Promise.all([
    col('users').find({}, { projection: { _id: 1, role: 1, username: 1, status: 1, 'studentProfile.admissionNo': 1, 'studentProfile.parentIds': 1 } }).toArray(),
    col('courses').find({}, { projection: { _id: 1, name: 1, stream: 1, medium: 1, status: 1 } }).toArray(),
    col('subjects').find({}, { projection: { _id: 1, courseId: 1, name: 1, units: 1, books: 1, status: 1 } }).toArray(),
    col('batches').find({}, { projection: { _id: 1, name: 1, courseId: 1, academicYear: 1, activeCount: 1, capacity: 1, teaching: 1, status: 1 } }).toArray(),
    col('enrollments').find({}, { projection: { _id: 1, studentId: 1, batchId: 1, academicYear: 1, status: 1 } }).toArray(),
    col('lectures').find({}, { projection: { _id: 1, batchId: 1 } }).toArray(),
    col('attendances').find({}, { projection: { _id: 1, lectureId: 1, studentId: 1 } }).toArray(),
    col('invoices').find({}, { projection: { _id: 1, studentId: 1, enrollmentId: 1, amount: 1, discount: 1, paidAmount: 1, finePaid: 1, status: 1 } }).toArray(),
    col('payments').find({}, { projection: { _id: 1, studentId: 1, kind: 1, status: 1, receiptNo: 1, allocations: 1 } }).toArray(),
    col('doubts').find({}, { projection: { _id: 1, studentId: 1, subjectId: 1 } }).toArray(),
  ]);

  const userIds = new Set(users.map((u) => String(u._id)));
  const courseIds = new Set(courses.map((c) => String(c._id)));
  const subjectIds = new Set(subjects.map((s) => String(s._id)));
  const batchIds = new Set(batches.map((b) => String(b._id)));
  const enrollmentIds = new Set(enrollments.map((e) => String(e._id)));
  const lectureIds = new Set(lectures.map((l) => String(l._id)));

  const issues = [];

  // 1. Batch activeCount vs actual active Enrollments
  const actualActiveByBatch = new Map();
  const activeEnrByStudentYear = new Map();
  for (const e of enrollments) {
    if (e.status === 'active') {
      const bid = String(e.batchId);
      actualActiveByBatch.set(bid, (actualActiveByBatch.get(bid) || 0) + 1);
      const sy = `${String(e.studentId)}|${e.academicYear}`;
      if (activeEnrByStudentYear.has(sy)) {
        issues.push({ kind: 'duplicate_active_enrollment', ref: sy });
      }
      activeEnrByStudentYear.set(sy, true);
    }
    if (!userIds.has(String(e.studentId))) issues.push({ kind: 'broken_ref_enrollment_student', ref: String(e._id) });
    if (!batchIds.has(String(e.batchId))) issues.push({ kind: 'broken_ref_enrollment_batch', ref: String(e._id) });
  }
  for (const b of batches) {
    const actual = actualActiveByBatch.get(String(b._id)) || 0;
    if ((b.activeCount || 0) !== actual) {
      issues.push({ kind: 'batch_activeCount_mismatch', batch: b.name, stored: b.activeCount || 0, actual });
    }
    if ((b.activeCount || 0) > b.capacity) {
      issues.push({ kind: 'batch_over_capacity', batch: b.name, activeCount: b.activeCount, capacity: b.capacity });
    }
    if (!courseIds.has(String(b.courseId))) issues.push({ kind: 'broken_ref_batch_course', ref: String(b._id) });
    for (const t of b.teaching || []) {
      if (!subjectIds.has(String(t.subjectId))) issues.push({ kind: 'broken_ref_teaching_subject', batch: b.name, ref: String(t.subjectId) });
      if (!userIds.has(String(t.teacherId))) issues.push({ kind: 'broken_ref_teaching_teacher', batch: b.name, ref: String(t.teacherId) });
    }
  }

  // 2. Invoice paidAmount/finePaid vs net Payment allocations minus reversals
  const netPaidByInv = new Map();
  const netFineByInv = new Map();
  const seenReceipts = new Set();
  for (const p of payments) {
    if (p.receiptNo) {
      if (seenReceipts.has(p.receiptNo)) issues.push({ kind: 'duplicate_receiptNo', ref: p.receiptNo });
      seenReceipts.add(p.receiptNo);
    }
    if (p.status !== 'success') continue;
    const sign = p.kind === 'reversal' ? -1 : 1;
    for (const a of p.allocations || []) {
      const iid = String(a.invoiceId);
      netPaidByInv.set(iid, (netPaidByInv.get(iid) || 0) + sign * (Number(a.amount) || 0));
      netFineByInv.set(iid, (netFineByInv.get(iid) || 0) + sign * (Number(a.fine) || 0));
    }
  }
  for (const inv of invoices) {
    const iid = String(inv._id);
    const expectedPaid = netPaidByInv.get(iid) || 0;
    const expectedFine = netFineByInv.get(iid) || 0;
    if ((inv.paidAmount || 0) !== expectedPaid) {
      issues.push({ kind: 'invoice_paidAmount_mismatch', invoiceId: iid, stored: inv.paidAmount || 0, expected: expectedPaid });
    }
    if ((inv.finePaid || 0) !== expectedFine) {
      issues.push({ kind: 'invoice_finePaid_mismatch', invoiceId: iid, stored: inv.finePaid || 0, expected: expectedFine });
    }
    if (!userIds.has(String(inv.studentId))) issues.push({ kind: 'broken_ref_invoice_student', ref: iid });
    if (!enrollmentIds.has(String(inv.enrollmentId))) issues.push({ kind: 'broken_ref_invoice_enrollment', ref: iid });
  }

  // 3. Duplicate checks (usernames, admissionNo, courses, subjects)
  const seenUsernames = new Set();
  const seenAdm = new Set();
  for (const u of users) {
    const uname = String(u.username || '').toLowerCase();
    if (seenUsernames.has(uname)) issues.push({ kind: 'duplicate_username', ref: uname });
    seenUsernames.add(uname);
    const adm = u.studentProfile?.admissionNo;
    if (adm) {
      if (seenAdm.has(adm)) issues.push({ kind: 'duplicate_admissionNo', ref: adm });
      seenAdm.add(adm);
    }
    for (const pid of u.studentProfile?.parentIds || []) {
      if (!userIds.has(String(pid))) issues.push({ kind: 'broken_ref_parentId', studentId: String(u._id), parentId: String(pid) });
    }
  }
  const seenCourses = new Set();
  for (const c of courses) {
    const k = `${String(c.name).toLowerCase()}|${String(c.stream || '').toLowerCase()}|${String(c.medium || 'English').toLowerCase()}`;
    if (seenCourses.has(k)) issues.push({ kind: 'duplicate_course', ref: k });
    seenCourses.add(k);
  }
  const seenSubjects = new Set();
  let unitFilesCount = 0;
  let bookFilesCount = 0;
  let outsideLearnNestPrefix = 0;
  for (const s of subjects) {
    const k = `${String(s.courseId)}|${String(s.name).toLowerCase()}`;
    if (seenSubjects.has(k)) issues.push({ kind: 'duplicate_subject', ref: k });
    seenSubjects.add(k);
    if (!courseIds.has(String(s.courseId))) issues.push({ kind: 'broken_ref_subject_course', ref: String(s._id) });
    for (const u of s.units || []) {
      if (u.file?.publicId) {
        unitFilesCount += 1;
        if (!String(u.file.publicId).startsWith('learnnest/learnnest/')) outsideLearnNestPrefix += 1;
      }
    }
    for (const b of s.books || []) {
      if (b.file?.publicId) {
        bookFilesCount += 1;
        if (!String(b.file.publicId).startsWith('learnnest/learnnest/')) outsideLearnNestPrefix += 1;
      }
    }
  }

  // 4. Broken refs on attendance & doubts
  for (const a of attendance) {
    if (!lectureIds.has(String(a.lectureId))) issues.push({ kind: 'broken_ref_attendance_lecture', ref: String(a._id) });
    if (!userIds.has(String(a.studentId))) issues.push({ kind: 'broken_ref_attendance_student', ref: String(a._id) });
  }
  for (const d of doubts) {
    if (!userIds.has(String(d.studentId))) issues.push({ kind: 'broken_ref_doubt_student', ref: String(d._id) });
    if (!subjectIds.has(String(d.subjectId))) issues.push({ kind: 'broken_ref_doubt_subject', ref: String(d._id) });
  }

  // 5. Key index presence check
  const checkIndex = async (colName, indexPattern) => {
    const exists = await db.listCollections({ name: colName }).hasNext();
    if (!exists) return false;
    const idxs = await col(colName).indexes();
    return idxs.some((idx) => JSON.stringify(idx.key) === JSON.stringify(indexPattern));
  };
  const indexes = {
    users_username: await checkIndex('users', { username: 1 }),
    courses_name_stream_medium: await checkIndex('courses', { name: 1, stream: 1, medium: 1 }),
    subjects_courseId_name: await checkIndex('subjects', { courseId: 1, name: 1 }),
    enrollments_student_year: await checkIndex('enrollments', { studentId: 1, academicYear: 1 }),
    attendance_lecture_student: await checkIndex('attendances', { lectureId: 1, studentId: 1 }),
    tests_daily_unique: await checkIndex('tests', { batchIds: 1, subjectId: 1, date: 1 }),
  };

  // 6. Verify read-only lock actually blocks writes!
  let writeLockVerified = false;
  try {
    await col('users').insertOne({ _test: true });
  } catch (err) {
    writeLockVerified = String(err.message).includes('READ_ONLY_INTEGRITY_LOCK');
  }

  // Optional Cloudinary live count check for main library (read-only search!)
  let liveLibraryAssets = null;
  if (dbName === 'learnnest' && process.env.CLOUDINARY_API_KEY) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    try {
      const r = await cloudinary.search.expression('resource_type:raw AND folder:learnnest/learnnest*').max_results(1).execute();
      liveLibraryAssets = r.total_count;
    } catch {
      liveLibraryAssets = 'error';
    }
  }

  await conn.close();
  return {
    dbName,
    writeLockVerified,
    counts: {
      users: users.length,
      courses: courses.length,
      subjects: subjects.length,
      batches: batches.length,
      enrollments: enrollments.length,
      lectures: lectures.length,
      attendance: attendance.length,
      invoices: invoices.length,
      payments: payments.length,
      doubts: doubts.length,
      unitFilesCount,
      bookFilesCount,
      outsideLearnNestPrefix,
      liveLibraryAssets,
    },
    indexes,
    issuesCount: issues.length,
    issues: issues.slice(0, 50),
  };
}

installReadOnlyLock();
const target = process.argv[2] || 'learnnest';
const result = await runCheck(target);
console.log(JSON.stringify(result, null, 2));
if (result.issuesCount > 0) process.exitCode = 1;
