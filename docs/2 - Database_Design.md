LearnNest

Database Design – Version 2.2

Based on Final Functionality List v1.0 · MongoDB with Mongoose · 30 collections

## 1. Common Rules

- Every document has _id, createdAt and updatedAt. Fields ending in Id are references.

- One fact is stored once. Small data read with its parent is embedded; fast-growing lists are separate.

- Money is a whole number in paise. Times are stored in UTC and shown in IST. A date field is an IST day, YYYY-MM-DD.

- file means {url, publicId, type, name, size}; the file itself is stored in Cloudinary.

- * marks a required field. | separates allowed values. [ ] means a list.

- Records with history change status and are not deleted.

## 2. People and Academic Setup

### users
All five roles. (features A, B, C, FE9)
- Identity: role* admin|teacher|student|parent|accountant, username*, name*, email, phone, avatar file, status active|inactive
- Security: passwordHash*, mustChangePassword, tokenVersion, resetTokenHash, resetExpiry
- notificationPrefs: {email, inApp, categories: {announcements, classes, attendance, study, tests, fees, doubts, chat}}
- studentProfile: admissionNo, dob, gender, address, parentIds [users], documents [{label, file}], guardianConsent {byId, at}, remarks [{teacherId, text, visibleToParent, at}], leftOn, leftReason
- teacherProfile: qualification, experience, joinDate, subjectIds [], availability [{day, startMin, endMin}]
- Indexes: username unique; studentProfile.admissionNo unique (sparse); role + status; studentProfile.parentIds; name

### settings
One document for the institute. (features K, E3)
- Fields: instituteName*, logo (`{publicId, url}`, PNG/JPG only <= 2 MB, DB-scoped `learnnest/<dbName>/branding/logo/...`, referenced by orphan cleanup), address, contactPhone, contactEmail, websiteTagline, aboutText, timingsText, academicYear*, lowAttendancePercent (default 75), lowAttendanceMinClasses (default 5), dailyQuizDurationMin (default 10), dailyEmailCap (default 250), passwordResetEmailReserve (default 30), aiEnabled (default false — off by default; Std 1-12 institute, AI not for school students under Google's terms), aiDailyLimit (default 50), aiChatStudentDailyLimit (default 20), aiChatGlobalDailyLimit (default 200), aiQuestionGenDailyLimit (default 20)
- Indexes: key unique (single document)

### courses
Standard with stream and medium. (features D1)
- Fields: name* (Class 11, 2-60 chars), stream (Science, 2-60 chars or empty), medium* (`English` | `Gujarati`, default `English`), status active|archived
- Indexes: name + stream + medium unique (case-insensitive collation en/strength 2)

### subjects
Subjects, structured smart syllabus, per-unit PDFs, and subject books. (features D1, I)
- Fields: courseId*, name* (2-60 chars, supports Unicode letters + combining vowel marks/matras for Gujarati/Hindi), status active|archived, revision (optimistic concurrency)
- units: [{_id, title (2-200 chars), order, status active|retired, file (optional private PDF), topics [{_id, name (2-200 chars), order, estimatedClasses 1-100, status active|retired}]}]
- books: [{_id, title, file (private PDF), uploadedBy, uploadedAt}]
- syllabus: {file, version, uploadedAt, uploadedBy}
- draft (admin only, select:false): {units (preserving unit `file`), sourceFile, extractionMeta, baseRevision, updatedBy, updatedAt}
- Indexes: courseId + name unique (case-insensitive collation en/strength 2)
- Cloudinary storage prefix: `learnnest/<dbName>/...` (legacy unprefixed `learnnest/...` stays readable; orphan cleanup deletes strictly inside own DB prefix and treats `syllabus.file`, `draft.sourceFile`, `units[].file`, `draft.units[].file`, and `books[].file` as referenced)

### batches
Batch, teachers, effective-dated timetable, backfill coverage and target dates. (features C, D)
- Fields: courseId*, name* (2-60 chars), academicYear*, capacity*, activeCount, startDate, endDate, status, revision, generatedThrough (IST YYYY-MM-DD)
- teaching: [{subjectId, teacherId}]
- slots: [{_id, day 1-7, startMin, endMin, subjectId, validFrom*, validTo}]
- previouslyCovered: [{subjectId*, topicId*, coveredBefore, note, recordedBy, recordedAt}]
- subjectTargets: [{subjectId*, targetDate}]
- autoDailyQuiz: [{subjectId*, enabled, questionCount 1-20, avoidRepeatDays 0-60, difficulty any|easy|medium|hard, updatedBy, updatedAt}]
- Indexes: courseId + name + academicYear unique (case-insensitive collation en/strength 2); teaching.teacherId

### enrollments
Student in a batch, with history. (features B3, B4, D2)
- Fields: studentId*, batchId*, academicYear* (copied from batch), status active|transferred|promoted|left, from*, to, reason, concessionPercent, subjectIds [] (empty means all), feePlanId
- Indexes: studentId + academicYear unique where status is active; batchId + status

### teacherLeaves
Leave requests (full IST days, max 60 days). (features C3)
- Fields: teacherId*, fromDate*, toDate*, reason* (admin & that teacher only), status pending|approved|rejected|cancelled, decidedBy, decidedAt
- Indexes: teacherId + fromDate; status + fromDate + toDate

### events
Academic calendar. (features D4)
- Fields: title*, kind holiday|exam|event, blocksClasses (always true for holiday, optional for exam/event), fromDate*, toDate*, batchIds [] (empty means all), description
- Indexes: fromDate

## 3. Classes, Attendance and Study

### lectures
Offline, live and recorded classes. (features C4, D, F)
- Who and what: batchId*, subjectId*, teacherId*, substituteTeacherId, slotId, rescheduledFromId, title, isExtra, sharedBatchIds [] (recorded videos for more batches)
- Coverage (replaces topicId): coverageLogged, topics [{topicId*, status completed|partial}], noNewTopic, noNewTopicKind revision|test|doubt|other, coverageNote (staff only), loggedBy, loggedAt
- Attendance state: attendanceMarked, attendanceRevision, attendanceMarkedBy, attendanceMarkedAt
- Cancellation: cancelledByEventId, cancelledByLeaveId, coverVersion, cancelReason, cancelRequest {requestedBy, requestedAt, reason, status pending|approved|rejected, decidedBy, decidedAt}
- When: date*, startMin, endMin, startAt*, endAt*, status scheduled|live|completed|cancelled
- Delivery: kind class|video, mode offline|livekit|youtube|upload, roomName, roomEpoch, youtubeId (live backup only), durationSec, liveStartedAt, liveEndedAt, liveLastTeacherSeenAt, liveEndedReason, liveSuggestionsIncomplete, chatDisabled, isRecording, recordingOwnerId, recordingLockId, recordingLockAt, blockedUserIds [], raisedHands [{userId, raisedAt, micGranted}], livePresence (select:false) [{userId, role, joinedAt, lastSeenAt, leftAt}], recordingParts [{_id, title, youtubeId, order, addedBy, addedAt}], videoMarkers [{_id, youtubeId, timeSec (0-43200), label (2-120 chars), createdBy, createdAt}] (max 30 per youtubeId, unique timeSec per youtubeId, enforced atomically), recordingNotifiedAt, recordingReminderSentAt, topicIds [] (uploaded videos), uploadedBy, hidden, hiddenAt, hiddenBy
- polls: [{_id, question, options [], isOpen, votes [{studentId, option}]}]
- Indexes: slotId + date unique (when slotId exists); batchId + date; teacherId + date; substituteTeacherId + date; topics.topicId; cancelledByEventId (sparse)

### attendance
One row per student per lecture. (features E)
- Fields: lectureId*, studentId*, batchId*, subjectId*, date*, status present|absent, source manual|live, confirmed, joinedSec, markedBy, editedBy, editedAt
- Indexes: lectureId + studentId unique; studentId + date; batchId + date

### watchProgress
Resume position & anti-skip watched segments per video part. (features F4, K1)
- Fields: studentId*, lectureId*, positionSec, completed, parts [{partId, youtubeId, positionSec, durationSec (monotonic — never shrinks), watchedRanges [[startSec, endSec]], watchedSec, completed, updatedAt}]
- Indexes: studentId + lectureId unique; lectureId

### bookmarks
Saved questions and private video moments. (features F7, G7)
- Fields: userId*, kind question|video, refId*, youtubeId (reordering-safe), positionSec, note
- Indexes: userId + kind + refId + youtubeId + positionSec unique; userId + kind + refId

### materials
Notes, formula sheets, past papers. (features G1, G6)
- Fields: batchIds* [], subjectId*, unitId, topicId, kind note|formula|pyq, title*, files [file], uploadedBy*, createdDate*, hidden, hiddenAt, hiddenBy
- Indexes: batchIds + subjectId + kind; hidden + createdAt

### assignments
Work set by a teacher. (features G2)
- Fields: batchId*, subjectId*, topicId, teacherId*, title*, instructions, files [], dueAt*, maxMarks* (>0, <=2 dec), status active|archived, createdDate*, reminderSentAt
- Indexes: batchId + dueAt; status + dueAt

### submissions
Student work and marks. (features G2)
- Fields: assignmentId*, studentId*, files [], submittedAt*, isLate, marks (0..maxMarks, <=2 dec), feedback, gradedBy, gradedAt, returnedAt, returnedNote, revision (optimistic 409)
- Indexes: assignmentId + studentId unique; studentId

## 4. Tests, Doubts and Revision

### questions
Question bank. (features G3, G4, I4, FE5)
- Fields: subjectId*, topicId*, type single|multiple|truefalse|numerical|fillblank|descriptive, text*, normalizedText*, image file (JPG/PNG <=5 MB private), options* [{_id, text}] (2-6 for objective), correct* [option ids], numericalAnswer, numericalTolerance, acceptedAnswers [], caseSensitive, modelAnswer (`select: false`), maxLength (100-5000, default 2000), status active|retired, explanation, difficulty easy|medium|hard, source manual|csv|ai, approved, replacesQuestionId, createdBy
- Indexes: subjectId + topicId + approved + status; subjectId + topicId + normalizedText + status; image.publicId (sparse)

### tests
Test, daily quiz, DPP, revision, offline exam. (features G5-G9, I1, FE5)
- Fields: kind test|daily|dpp|revision|offline, title*, batchIds* [], subjectId, date, studentId (revision only)
- Sections: sections [{_id, title, order}] (optional; shuffle stays within each section; no section timers)
- Questions: items [{questionId, sectionId, marks, voided, voidReason, correctedCorrect, correctedNumericalAnswer, correctedTolerance, correctedAcceptedAnswers, correctedCaseSensitive, correctedAt, correctedBy, correctionNote}], maxMarks*, originalMaxMarks
- Rules: opensAt, closesAt, durationMin (null for untimed DPP/offline), negativeMarks, shuffle, published, isAutoGenerated, editVersion, regradeVersion, createdBy
- Indexes: batchIds + kind + opensAt; batchIds + subjectId + date unique for daily; studentId + kind; items.questionId

### attempts
One attempt or offline result. (features G5, G8, G9, FE5)
- Fields: testId*, studentId*, batchId*, status in_progress|submitted|auto_submitted|absent, gradingStatus complete|pending (default complete), gradingRevision (shared optimistic lock across manual grading, regrade & void), startedAt, deadlineAt, submittedAt, score (null while gradingStatus is pending), notScored (when all questions voided)
- Shuffle snapshots: questionOrder [questionId], optionOrders [{questionId, optionIds []}]
- answers: [{questionId, topicId, selected [], numericAnswer, textAnswer, markedForReview, clientSeq, isCorrect, marks, needsManualGrading, manualFeedback, gradedBy, gradedAt}]
- Indexes: testId + studentId unique; studentId + submittedAt; testId + batchId + score; status + deadlineAt; answers.questionId

### revisionItems
Weak topics of each student (no AI; spaced intervals 2, 4, 7, 15 days -> mastered). (features I1, I2)
- Fields: studentId*, batchId*, subjectId*, topicId*, wrongCount, doubtCount, level (0-4), mastered, lastResult (pending|correct|wrong|mastered), lastReviewedAt, nextRevisionAt, signalVersion
- Indexes: studentId + topicId unique; nextRevisionAt; batchId + topicId

### doubts
Doubt and its replies. (features H1, H2)
- Fields: studentId*, batchId*, subjectId*, topicId, title*, text, images [file] (max 3 private JPG/PNG <=5 MB), assignedTo, status pending|assigned|answered|resolved, sourceRef {kind missed_topic|recording|test_question, refId, label}, assignedAt, lastAnsweredAt, resolvedAt, autoResolved
- replies: [{_id, userId, text, file, helpful, at}]
- Indexes: batchId + status; assignedTo + status + assignedAt; studentId + createdAt; status + lastAnsweredAt

### shareddoubts *(Section 9.1 — FE7)*
Separate cleaned copy of an answered/resolved doubt for similar-doubt lookup. Strict privacy: never stores studentId, studentName, batchId, images, or reply files.
- Fields: sourceDoubtId* (ref Doubt), subjectId*, topicId, title* (2-200), questionText* (2-4000), answerText* (2-4000), tokens [String] (Unicode NFC English/Gujarati/Hindi), sourceQuestionId (ref Question, sparse; open-test guard follows `replacesQuestionId` copy chain in both directions on share and every read), sharedBy*, sharedAt
- Indexes: sourceDoubtId unique; subjectId + topicId + sharedAt; sourceQuestionId (sparse)

### competitions *(Section 9.2 — FE2)*
Batch XP competitions between 2+ distinct active batches of the same course and academic year. XP totals and badges themselves are calculated live and NEVER stored.
- Fields: title* (2-120), courseId* (ref Course), academicYear*, batchIds* ([ref Batch], min 2 distinct), startDate* (IST YYYY-MM-DD, not in past on create), endDate* (IST YYYY-MM-DD, max 366 days), status* (active|finalised|cancelled), snapshot {batchResults [{batchId, batchName, totalXp, eligibleStudents, averageXp, rank, isWinner}], totalCompetitionDays, finalizedTestCount, unmarkedClassesWarningCount}, finalisedAt, finalisedBy, cancelledAt, cancelledBy, cancelReason, createdBy*
- Indexes: courseId + status + startDate; batchIds + status + startDate; status + endDate

### ptmslots *(Section 9.3 — FE3)*
Parent-teacher meeting slots with atomic double-booking & parent+student overlap protection. Past bookings are never overwritten (parent cancel keeps cancelled doc and creates a fresh available slot if conflict-free).
- Fields: teacherId*, date* (IST YYYY-MM-DD), startMin*, endMin*, startAt*, endAt*, mode* (in_person|phone|online), locationOrLink, status* (available|booked|completed|cancelled), booking {parentId*, studentId*, batchId*, note, bookedAt*}, conflictWarning {kind, refId, message, at}, cancelledAt, cancelledBy, cancelReason, cancelledByLeaveId, completedAt, completedBy, createdBy*
- Indexes: teacherId + date + startMin; booking.parentId + date + startMin (sparse); booking.studentId + date + startMin (sparse); status + startAt
- Added `ptmLockSeq` (`select: false`) on `users` to serialize overlapping bookings per parent and per student.

### studentidcards *(Section 9.3 — FE12)*
Student ID cards with random 256-bit opaque QR token (zero PII, zero auth privilege). Verification requires admin/teacher login and checks live user status, active enrollment, and `academicYear` match.
- Fields: studentId*, token* (unique base64url), status* (active|revoked), courseId, batchId, academicYear, issuedAt*, issuedBy*, revokedAt, revokedBy, revokeReason
- Indexes: token unique; studentId unique partial where status='active'; studentId + issuedAt

## 5. Communication

### conversations
Batch, direct and live class chats. (features F1, H3, H5)
- Fields: kind batch|direct|lecture, batchId, lectureId, memberIds [] (direct), studentId (parent chat), directKey, teachersOnly, mutedStudentIds [], lastMessageAt, reads [{userId, at, seq}]
- Indexes: directKey unique (sparse); batchId unique for batch; lectureId unique for lecture; memberIds

### messages
Chat messages. (features H3, H5)
- Fields: conversationId*, senderId*, text, file (private JPG/PNG/PDF <=5 MB), deleted, deletedTextBackup (select:false), deletedFileBackup (select:false), deletedBy, deletedAt, reports [{reporterId, reason, at}] (select:false), reportStatus none|open|dismissed|actioned, reviewedBy, reviewedAt
- Indexes: conversationId + createdAt; reportStatus + createdAt (partial open)

### announcements
Notices. (features H4)
- Fields: authorId*, title*, body*, batchIds [] (empty means all; intersected with roles when both set), roles [], pinned, pinnedAt, hidden, hiddenAt, hiddenBy
- Indexes: hidden + pinned + createdAt; batchIds + createdAt; authorId + createdAt

### notifications
In-app alerts. (features E3, H4, H6)
- Fields: userId*, type*, title*, body, link, readAt, emailedAt, dedupeKey
- Indexes: userId + createdAt; dedupeKey unique (sparse); auto-delete after 90 days

### tickets
Inquiry, online admission, complaint, feedback. (features A6, H7)
- Fields: refNo* (unique atomic), kind* (inquiry|admission|complaint|feedback), userId, name*, email, phone, subject, message*, aboutCategory, admissionData {student, parent, courseId, consentGiven, consentAt}, createdUserId, createdParentId, createdEnrollmentId, status open|in_progress|resolved|rejected, decisionReason, decidedBy, decidedAt, replies [{userId, authorName, authorRole, text, at}]
- Indexes: refNo unique; kind + status + createdAt; userId + createdAt; admissionData.courseId + status

## 6. Fees and System

### feePlans
Fee plan of a batch (multiple allowed per batch; locked once invoices exist). (features J1, J4)
- Fields: batchId*, name*, total*, instalments [{no, label, amount, dueDate}], lateFinePerDay, maxFine (null/0 means no cap), status active|archived
- Indexes: batchId + name unique (case-insensitive collation en/strength 2); batchId + status

### invoices
One instalment of one student. (features J1, J4, J5)
- Fields: studentId*, enrollmentId*, planId*, instalmentNo*, label, amount*, discount, discountReason, lateFinePerDay, maxFine, fine, finePaid, fineWaived, fineWaiveReason, paidAmount, principalClearedDate, dueDate*, status pending|partial|paid|cancelled, cancelReason, closedAtPaidAmount
- Indexes: enrollmentId + planId + instalmentNo unique **partial** where status != cancelled (cancelled invoices never block regeneration); studentId + dueDate; status + dueDate; planId

### payments
Payments and reversals (no edit/delete; reversed via one reversal row). (features J2, J3, J6, J7)
- Fields: studentId*, allocations* [{invoiceId, amount, fine}], kind payment|reversal, reversesPaymentId, amount*, method cash|upi|bank|razorpay, status created|success|failed, orderId, paymentId, targetInvoiceIds [invoices], targetKey, failureReason, unallocatedAmount, unallocatedStatus none|pending_review|applied|refunded, unallocatedResolutionNote, unallocatedRefundRef, unallocatedAppliedInvoiceId, unallocatedAppliedAmount, unallocatedResolvedBy, unallocatedResolvedAt, receiptNo, idempotencyKey, requestHash (select:false), paidAt*, paidDate*, recordedBy, note
- Indexes: orderId, paymentId, receiptNo, reversesPaymentId and idempotencyKey unique (sparse); allocations.invoiceId; status + paidAt; studentId + paidAt; studentId + status + targetKey (sparse); unallocatedStatus (sparse)

### users (Section 3.1 addition)
- Added `feeLockSeq` (`select: false`) to serialize payment, reversal, discount, waive, transfer, promotion, and withdrawal transactions per student without touching `tokenVersion`.

### activityLogs
Who changed what. (features K9)
- Fields: actorId*, action*, entity*, entityId*, before, after
- Indexes: entity + entityId; createdAt

### counters
Running numbers, permanent alert state and daily limits. (features B1, E3, I3, J6, FE4)
- Fields: key*, value*, expiresAt (omitted for permanent keys: `student_id:*`, `receipt:*`, `salary_slip:*`, `low_att_state:*`)
- Indexes: key unique; auto-delete at expiresAt

### salaries
Monthly teacher salary records (integer paise; no tax calculation; no real money transfer). (features FE4, FE9)
- Fields: teacherId*, month* (`YYYY-MM`, no future months; inactive teachers allowed), base*, additions [{_id, label, amount}], deductions [{_id, label, amount}], net* (server-computed, >= 0), note, status draft|paid|reversed, paidDate, paidAt, paidMethod cash|upi|bank|cheque, paymentReference, paidBy, slipNo (`LN-SAL-FYxxxx-xx-0001`), payIdempotencyKey (`select: false`), reversesSalaryId, reversedAt, reversedBy, reversalReason, createdBy*, updatedBy
- Indexes: teacherId + month unique **partial** where `status $in ['draft', 'paid']` (reversed records free the slot for a replacement); status + month; paidDate; slipNo unique (sparse); payIdempotencyKey unique (sparse); reversesSalaryId unique (sparse)
- Privacy: salary mutations log metadata only in `activityLogs` (never amounts); responses send `Cache-Control: no-store, private`.

### lectures (Section 9.6 addition)
- Added `coverageEditedBy`, `coverageEditedAt`, `attendanceEditedBy`, `attendanceEditedAt` so later edits preserve the original first-logged `loggedAt`/`loggedBy` and `attendanceMarkedAt`/`attendanceMarkedBy` timestamps for on-time teacher activity tracking.

## 7. Calculated, Not Stored

| Information | Worked out from |
|---|---|
| Academic history | enrollments, attendance, attempts |
| Teacher workload | batches.teaching, batches.slots, lectures |
| Attendance percentage and alerts | attendance |
| Rank, leaderboard, subject-wise analysis, streaks | attempts and tests |
| Course completion and progress | lectures, watchProgress, submissions, attempts |
| Fee defaulters and collection reports | invoices and payments |
| Dashboards, search and CSV export | existing collections |

## 8. Integrity Rules for the Code

- A student has one active batch in an academic year. A teacher can teach many batches across courses, and sees only those students.

- Use a transaction for payments, reversals, batch transfer and promotion. invoices.paidAmount = successful payments minus reversals.

- The server decides the payment amount and verifies the Razorpay signature. A repeated callback cannot pay twice.

- Refuse a timetable or substitute entry that clashes for a teacher or batch, or a substitute who is on leave.

- Refuse enrolment beyond batch capacity. A transfer closes the old enrollment and opens a new one.

- Never send correct answers before submission. The server checks the test deadline.

- Never return passwordHash, reset token or private remarks to the wrong role.

- Each role sees only its own data: a student their batch, a parent their children, a teacher their batches.

- Courses, subjects and batches in use are archived, not deleted.

## 9. Scenarios Checked

| Situation | How it is handled |
|---|---|
| A batch offers two fee plans | Enrollment stores the chosen feePlanId |
| Student joins only some subjects | enrollments.subjectIds limits classes, material and tests |
| Parent pays several instalments at once | One payment with allocations |
| Same video, notes or test for many batches | Shared by a list of batches, no copies |
| Question edited after a test | Old question is retired and a copy is made; used tests are locked |
| Options are shuffled | Answers point to option ids, not positions |
| Two admissions take the last seat | batches.activeCount is updated with a capacity condition |
| Parent reads teacher feedback | Only remarks marked visibleToParent |
| Batch transfer with unpaid fees | Unpaid old invoices are cancelled; money already paid stays on record and admin adjusts the concession |
| Student leaves the institute | Enrollment closes, future invoices are cancelled, past dues stay |
| Browser closes during Razorpay payment | Razorpay webhook confirms it |
| Student has no email and forgets password | Admin resets it |
| Teacher leaves or is deactivated | Admin reassigns teaching and future lectures first; history stays |
| Wrong answer key | Teacher corrects it and attempts are graded again |
| Live join creates attendance | Counts only after the teacher confirms |

## 10. Post-v1.0 Additions (Prompt 9.7 — FE10)

### `payments` (new fields)
- `refundedAmount`, `refundPendingAmount` (integer paise; gateway refund totals)
- `unallocatedGatewayRefunded`, `unallocatedGatewayPending`, `unallocatedManualRefunded` (kept strictly separate from `unallocatedStatus` / `unallocatedAmount` so excess is never subtracted twice)
- `allocatedGatewayRefunded`, `allocatedGatewayPending`

### `refunds`
- Fields: `paymentId`, `studentId`, `origin` (`app|dashboard`), `razorpayPaymentId`, `razorpayRefundId` (unique sparse), `receiptTag` (unique), `amount` (paise, `>= 100`), `scope` (`unallocated_only|allocated|external`), `status` (`pending|processed|failed`), `reason`, `idempotencyKey` (unique sparse), `requestHash` (`select: false`), `invoiceAdjustments[]`, `needsManualReconcile`, `reconcileNote`, `recoveredFromFailed`, `markedFailedManually`, `uncertainTimeout`, `requestedBy`, `requestedAt`, `processedAt`, `processedDate` (IST `YYYY-MM-DD`), `failureReason`, `webhookEventIds[]`, `lastCheckedAt`, `lastCheckFound`.
- Indexes: `{ razorpayRefundId: 1 }` (unique sparse), `{ receiptTag: 1 }` (unique), `{ idempotencyKey: 1 }` (unique sparse), `{ paymentId: 1, createdAt: -1 }`, `{ studentId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }`, `{ status: 1, processedDate: 1 }`, `{ origin: 1, needsManualReconcile: 1 }`.

### `backups`
- Fields: `backupId` (unique), `dbName`, `trigger` (`scheduled|catchup|manual`), `status` (`running|success|failed|pruned`), `dayIST`, `startedAt`, `finishedAt`, `durationMs`, `snapshotMode` (`snapshot|sequential_fallback`), `snapshotNote`, `collectionCount`, `documentCount`, `rawBytes`, `compressedBytes`, `encryptedBytes`, `chunkCount`, `chunks[]` (`partIndex`, `publicId`, `bytes`, `sha256`), `manifestPublicId`, `manifestSha256`, `keyFingerprint`, `error`, `prunedAt`, `triggeredBy`.
- Indexes: `{ backupId: 1 }` (unique), `{ status: 1, startedAt: -1 }`, `{ dayIST: 1, startedAt: -1 }`.
