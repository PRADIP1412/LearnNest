import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { parse } from 'csv-parse/sync';
import { Batch } from '../models/Batch.js';
import { Counter } from '../models/Counter.js';
import { Enrollment } from '../models/Enrollment.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getTodayIST } from '../utils/clock.js';
import { isValidDateString } from '../utils/date.js';
import { escapeCsvCell } from './feeReports.service.js';
import { recordActivity } from './activityLog.service.js';
import {
  findDuplicateStudents,
  findMatchingParents,
  generateTempPassword,
  sendWelcomeEmailAsync,
} from '../modules/users/users.service.js';

export const MAX_IMPORT_ROWS = 500;
const UTF8_BOM = '\uFEFF';

const TEMPLATE_HEADERS = [
  'name',
  'dob',
  'gender',
  'phone',
  'email',
  'address',
  'parentName',
  'parentPhone',
  'parentEmail',
];

export function buildStudentImportTemplateCsv() {
  const sample = [
    'Riya Patel',
    '2011-04-15',
    'female',
    '9876543210',
    'riya@example.com',
    'Ahmedabad',
    'Meera Patel',
    '9876543211',
    'meera@example.com',
  ];
  return (
    UTF8_BOM +
    [TEMPLATE_HEADERS.join(','), sample.map(escapeCsvCell).join(',')].join('\r\n') +
    '\r\n'
  );
}

function normalizeStr(v) {
  return String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

function parseImportCsv(csvText) {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new AppError('CSV content is required.', { statusCode: 400, code: 'EMPTY_CSV' });
  }
  const stripped = csvText.replace(/^\uFEFF/, '');
  let records;
  try {
    records = parse(stripped, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    });
  } catch {
    throw new AppError('Could not parse CSV file. Please use the template format.', {
      statusCode: 400,
      code: 'INVALID_CSV',
    });
  }
  if (!records.length) {
    throw new AppError('CSV file has no student rows.', { statusCode: 400, code: 'EMPTY_CSV' });
  }
  if (records.length > MAX_IMPORT_ROWS) {
    throw new AppError(`CSV import supports at most ${MAX_IMPORT_ROWS} rows per upload.`, {
      statusCode: 400,
      code: 'TOO_MANY_ROWS',
    });
  }
  return records.map((raw, idx) => ({
    rowIndex: idx + 1,
    name: normalizeStr(raw.name || raw.Name),
    dob: normalizeStr(raw.dob || raw.DOB),
    gender: normalizeStr(raw.gender || raw.Gender).toLowerCase(),
    phone: normalizeStr(raw.phone || raw.Phone),
    email: normalizeStr(raw.email || raw.Email).toLowerCase(),
    address: normalizeStr(raw.address || raw.Address),
    parentName: normalizeStr(raw.parentName || raw.parent_name || raw['Parent Name']),
    parentPhone: normalizeStr(raw.parentPhone || raw.parent_phone || raw['Parent Phone']),
    parentEmail: normalizeStr(raw.parentEmail || raw.parent_email || raw['Parent Email']).toLowerCase(),
  }));
}

async function generateNextStudentId(session) {
  const year = getTodayIST().slice(0, 4);
  const key = `student_id:${year}`;
  const doc = await Counter.findOneAndUpdate(
    { key },
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: 'after', session }
  ).lean();
  const seq = String(doc.value).padStart(4, '0');
  return `LN${year}-${seq}`;
}

async function generateUniqueParentUsername(baseName, session) {
  const cleanBase = String(baseName || 'parent')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12) || 'parent';
  for (let i = 0; i < 10; i += 1) {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    const candidate = `p_${cleanBase}_${suffix}`;
    const exists = await User.exists({ username: candidate }).session(session);
    if (!exists) return candidate;
  }
  return `p_${Date.now()}_${Math.floor(Math.random() * 999)}`;
}

/**
 * Preview CSV rows without writing anything.
 * - Flags validation errors
 * - Flags duplicate students (DB & inside CSV) as `duplicate_warning` (Correction #2: admin can choose "create anyway")
 * - Matches existing parents by email or phone
 * - Checks optional batch existence & remaining capacity
 */
export async function previewStudentImport({ csvText, batchId = null }) {
  const rows = parseImportCsv(csvText);

  let batchInfo = null;
  if (batchId) {
    const batch = await Batch.findById(batchId).select('_id name academicYear capacity activeCount status').lean();
    if (!batch || batch.status !== 'active') {
      throw new AppError('Selected batch not found or archived.', { statusCode: 400, code: 'INVALID_BATCH' });
    }
    batchInfo = {
      id: String(batch._id),
      name: batch.name,
      academicYear: batch.academicYear,
      capacity: batch.capacity,
      activeCount: batch.activeCount || 0,
      remainingSeats: Math.max(0, batch.capacity - (batch.activeCount || 0)),
    };
  }

  const seenInCsv = new Map(); // normalizedName|dob -> rowIndex
  const previewRows = [];
  let errorCount = 0;
  let duplicateCount = 0;
  let validCount = 0;

  for (const row of rows) {
    const errors = [];
    if (!row.name || row.name.length < 2) errors.push('Name must be at least 2 characters');
    if (row.dob && !isValidDateString(row.dob)) errors.push('DOB must be YYYY-MM-DD');
    if (row.gender && !['male', 'female', 'other'].includes(row.gender)) {
      errors.push('Gender must be male, female, or other');
    }
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      errors.push('Invalid student email');
    }
    if (row.parentEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.parentEmail)) {
      errors.push('Invalid parent email');
    }

    let duplicateMatches = [];
    let csvDuplicateOf = null;
    if (row.name && row.dob) {
      const dupKey = `${row.name.toLowerCase()}|${row.dob}`;
      if (seenInCsv.has(dupKey)) {
        csvDuplicateOf = seenInCsv.get(dupKey);
      } else {
        seenInCsv.set(dupKey, row.rowIndex);
      }
      duplicateMatches = await findDuplicateStudents({ name: row.name, dob: row.dob });
    }

    let matchingParents = [];
    if (row.parentEmail || row.parentPhone) {
      matchingParents = await findMatchingParents({
        email: row.parentEmail || undefined,
        phone: row.parentPhone || undefined,
      });
    }

    let status = 'valid';
    if (errors.length > 0) {
      status = 'error';
      errorCount += 1;
    } else if (duplicateMatches.length > 0 || csvDuplicateOf !== null) {
      status = 'duplicate_warning';
      duplicateCount += 1;
    } else {
      validCount += 1;
    }

    previewRows.push({
      ...row,
      status,
      errors,
      csvDuplicateOf,
      existingDuplicates: duplicateMatches.map((d) => ({
        id: String(d.id || d._id),
        name: d.name,
        username: d.username,
        admissionNo: d.admissionNo || d.studentProfile?.admissionNo || '',
      })),
      matchingParents: matchingParents.map((p) => ({
        id: String(p.id || p._id),
        name: p.name,
        username: p.username,
        phone: p.phone || '',
        email: p.email || '',
      })),
    });
  }

  return {
    totalRows: previewRows.length,
    validCount,
    duplicateCount,
    errorCount,
    batch: batchInfo,
    capacitySufficient: batchInfo ? batchInfo.remainingSeats >= validCount : true,
    rows: previewRows,
  };
}

/**
 * Commits a chunk of parsed student rows (Correction #1).
 * - Safe to resume after a dropped connection: skips already-existing exact match (name+dob+phone/email)
 *   and lists those accounts under `needsPasswordReset` so admin can reset their passwords.
 * - Correction #2: Duplicate rows (same name + DOB) are skipped UNLESS explicitly included in
 *   `allowDuplicateRowIndices` ("create anyway").
 * - Temporary passwords are returned ONCE in memory and NEVER stored or logged.
 * - Bulk welcome emails are strictly OFF by default (`sendEmail = false`).
 */
export async function commitStudentImportChunk({
  actorId,
  rows = [],
  batchId = null,
  allowDuplicateRowIndices = [],
  sendEmail = false,
}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AppError('No rows provided.', { statusCode: 400, code: 'EMPTY_CHUNK' });
  }
  if (rows.length > 100) {
    throw new AppError('Import chunks may contain at most 100 rows.', {
      statusCode: 400,
      code: 'CHUNK_TOO_LARGE',
    });
  }

  const allowSet = new Set((allowDuplicateRowIndices || []).map(Number));
  const todayIST = getTodayIST();
  const credentials = [];
  const skipped = [];
  const needsPasswordReset = [];
  const failed = [];
  let createdCount = 0;

  for (const raw of rows) {
    const rowIndex = Number(raw.rowIndex) || 0;
    const name = normalizeStr(raw.name);
    const dob = normalizeStr(raw.dob);
    const gender = normalizeStr(raw.gender).toLowerCase();
    const phone = normalizeStr(raw.phone);
    const email = normalizeStr(raw.email).toLowerCase();
    const address = normalizeStr(raw.address);
    const parentName = normalizeStr(raw.parentName);
    const parentPhone = normalizeStr(raw.parentPhone);
    const parentEmail = normalizeStr(raw.parentEmail).toLowerCase();

    if (!name || name.length < 2) {
      failed.push({ rowIndex, name, reason: 'Name must be at least 2 characters.' });
      continue;
    }
    if (dob && !isValidDateString(dob)) {
      failed.push({ rowIndex, name, reason: 'Invalid DOB format (YYYY-MM-DD).' });
      continue;
    }

    const session = await mongoose.startSession();
    try {
      let rowResult = null;
      await session.withTransaction(async () => {
        // Check existing matching students by name + DOB
        if (name && dob) {
          const dups = await findDuplicateStudents({ name, dob, session });
          if (dups.length > 0 && !allowSet.has(rowIndex)) {
            const first = dups[0];
            rowResult = {
              kind: 'skipped_existing',
              id: String(first.id || first._id),
              name: first.name,
              username: first.username,
              admissionNo: first.admissionNo || first.studentProfile?.admissionNo || '',
              reason: 'Already exists (same name and DOB).',
            };
            return;
          }
        }

        // Resolve or create parent (optional)
        let parentDoc = null;
        let parentTempPassword = null;
        let parentCreated = false;
        if (parentPhone || parentEmail) {
          const matches = await findMatchingParents({
            email: parentEmail || undefined,
            phone: parentPhone || undefined,
            session,
          });
          if (matches.length > 0) {
            parentDoc = await User.findById(matches[0].id || matches[0]._id).session(session);
          } else if (parentName) {
            parentTempPassword = generateTempPassword();
            const parentHash = await bcrypt.hash(parentTempPassword, 10);
            const pUsername = await generateUniqueParentUsername(parentName, session);
            const [createdParent] = await User.create(
              [
                {
                  name: parentName,
                  username: pUsername,
                  email: parentEmail || undefined,
                  phone: parentPhone || undefined,
                  passwordHash: parentHash,
                  role: 'parent',
                  status: 'active',
                  mustChangePassword: true,
                },
              ],
              { session }
            );
            parentDoc = createdParent;
            parentCreated = true;
          }
        }

        const admissionNo = await generateNextStudentId(session);
        const tempPassword = generateTempPassword();
        const studentHash = await bcrypt.hash(tempPassword, 10);

        const [studentDoc] = await User.create(
          [
            {
              name,
              username: admissionNo.toLowerCase(),
              email: email || undefined,
              phone: phone || undefined,
              passwordHash: studentHash,
              role: 'student',
              status: 'active',
              mustChangePassword: true,
              studentProfile: {
                admissionNo,
                ...(dob ? { dob } : {}),
                ...( ['male', 'female', 'other'].includes(gender) ? { gender } : {} ),
                ...(address ? { address } : {}),
                parentIds: parentDoc ? [parentDoc._id] : [],
              },
            },
          ],
          { session }
        );

        let enrolledBatchName = '';
        if (batchId) {
          const updatedBatch = await Batch.findOneAndUpdate(
            {
              _id: batchId,
              status: 'active',
              $expr: { $lt: ['$activeCount', '$capacity'] },
            },
            { $inc: { activeCount: 1 } },
            { returnDocument: 'after', session }
          ).lean();
          if (!updatedBatch) {
            throw new AppError('Batch is full or archived.', { statusCode: 409, code: 'BATCH_FULL' });
          }
          await Enrollment.create(
            [
              {
                studentId: studentDoc._id,
                batchId: updatedBatch._id,
                academicYear: updatedBatch.academicYear,
                status: 'active',
                from: todayIST,
                subjectIds: [],
              },
            ],
            { session }
          );
          enrolledBatchName = updatedBatch.name;
        }

        rowResult = {
          kind: 'created',
          rowIndex,
          student: {
            id: String(studentDoc._id),
            name: studentDoc.name,
            username: studentDoc.username,
            admissionNo,
            temporaryPassword: tempPassword,
            batchName: enrolledBatchName,
            email: studentDoc.email || '',
          },
          parent: parentCreated
            ? {
                id: String(parentDoc._id),
                name: parentDoc.name,
                username: parentDoc.username,
                temporaryPassword: parentTempPassword,
                email: parentDoc.email || '',
              }
            : null,
        };
      });

      if (rowResult?.kind === 'skipped_existing') {
        skipped.push(rowResult);
        needsPasswordReset.push({
          id: rowResult.id,
          name: rowResult.name,
          username: rowResult.username,
          admissionNo: rowResult.admissionNo,
        });
      } else if (rowResult?.kind === 'created') {
        createdCount += 1;
        credentials.push({
          rowIndex: rowResult.rowIndex,
          role: 'student',
          name: rowResult.student.name,
          username: rowResult.student.username,
          admissionNo: rowResult.student.admissionNo,
          temporaryPassword: rowResult.student.temporaryPassword,
          batchName: rowResult.student.batchName,
        });
        if (rowResult.parent) {
          credentials.push({
            rowIndex: rowResult.rowIndex,
            role: 'parent',
            name: rowResult.parent.name,
            username: rowResult.parent.username,
            admissionNo: '',
            temporaryPassword: rowResult.parent.temporaryPassword,
            batchName: '',
          });
        }
        // Bulk email is strictly OFF by default!
        if (sendEmail) {
          const targetEmail = rowResult.student.email || rowResult.parent?.email;
          if (targetEmail) {
            sendWelcomeEmailAsync({
              to: targetEmail,
              name: rowResult.student.name,
              username: rowResult.student.username,
              role: 'student',
              temporaryPassword: rowResult.student.temporaryPassword,
              isForChild: !rowResult.student.email,
            });
          }
        }
      }
    } catch (err) {
      failed.push({ rowIndex, name, reason: err?.message || 'Could not create student.' });
    } finally {
      await session.endSession();
    }
  }

  // NEVER log passwords into activityLogs!
  await recordActivity({
    actorId,
    action: 'users.import_chunk',
    entity: 'users',
    entityId: actorId,
    after: {
      chunkSize: rows.length,
      createdCount,
      skippedCount: skipped.length,
      failedCount: failed.length,
      batchId: batchId || null,
      sendEmail: Boolean(sendEmail),
    },
  });

  return {
    createdCount,
    skippedCount: skipped.length,
    failedCount: failed.length,
    credentials,
    skipped,
    needsPasswordReset,
    failed,
  };
}
