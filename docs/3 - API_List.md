LearnNest

API List and Role Permissions – Version 1.0

Base path /api/v1 · A = Admin, T = Teacher, S = Student, P = Parent

## 1. Common Rules

- Success: {success, data, meta}. Failure: {success: false, error: {code, message, fields}}.

- Status codes: 400 invalid input, 401 not logged in, 403 not allowed, 404 not found, 409 conflict or duplicate, 429 too many requests, 500 server error.

- Every private route checks login, role and ownership, and validates input.

- Lists accept page, limit, search, sort and filters.

- The same resource is used by all roles; the server filters the data.

## 2. Auth and Profile

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| POST /auth/login | Public | Wrong password, inactive account, too many tries | A1,A2 |
| POST /auth/forgot-password | Public | Same reply whether the user exists or not | A3 |
| POST /auth/reset-password | Public | Expired or used token | A3 |
| POST /auth/change-password | All | Required on first login; wrong old password | A3 |
| POST /auth/logout-all | All | Makes every old token invalid | A4 |
| GET PATCH /me | All | Profile, photo, preferences; role cannot be changed | A5,H6 |

## 3. Users

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET POST /users | A; T reads own students | Filter by role, batch, search; duplicate username | A2,B1,C1,K4 |
| GET PATCH /users/:id | A; T, P limited | Fields filtered by role; documents, consent, status | B2,B5,C2 |
| POST /users/:id/reset-password | A | Temporary password | A2 |
| POST /users/:id/remarks | T, A | Teacher of that student only | B6,K3 |
| GET /users/:id/history | A, T, S, P | Own or child only | B3 |
| GET /teachers/:id/workload | A, T | Weekly classes, substitute duties, leave days & pending requests (teacher sees own) | C2 |
| POST /users/import | A | CSV; returns row-wise errors | K5 |

## 4. Academics

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET POST /courses, PATCH /courses/:id | A writes; All read | Supports `medium` filter & `limit` up to 500; unique by `name + stream + medium`; archive blocked while batches are active | D1 |
| GET POST /subjects, GET PATCH /subjects/:id | A writes; GET /:id scoped to A, teachers of subject, taking students, their parents | Supports `medium`, `standard`, and `limit` up to 500; summary list never leaks draft/units; syllabus read requires access; published PDF, unit PDFs, and books use short-lived links | D1 |
| GET /subjects/:id/learning-path | S | Current active enrollment only; calls `syncStudentRevisionItems`; per-unit steps (`Class coverage`, notes informational/excluded, recordings, online non-voided practice tests, revision status); omits empty steps; ignores retired units/topics & drafts; no locking | FE6 |
| GET /subjects/:id/units/:unitId/file | A, teachers of subject, taking students, their parents | Short-lived signed URL for a unit's private PDF | D1 |
| GET /subjects/:id/books/:bookId/file, POST /subjects/:id/books, DELETE /subjects/:id/books/:bookId | GET: same syllabus viewers; POST/DELETE: A | Subject-level reference books (private PDFs, max 10 MB; delete removes DB ref before asset cleanup) | D1 |
| POST /subjects/:id/syllabus/extract | A | PDF only, max 10 MB, Gemini extraction saved as draft only; handles timeout, 503 retry, daily limit, unreadable | D1,I |
| PUT /subjects/:id/syllabus/draft | A | Saves draft edits (add/edit/delete/reorder/merge/split/rename-map); optimistic `revision` (`409` if stale) | D1 |
| GET /subjects/:id/syllabus/compare | A | Diffs draft vs live (added/changed/removed, `inUse`, affected batches) | D1 |
| POST /subjects/:id/syllabus/confirm | A | Atomic publish with `revision` check; rejects empty syllabus/unit; keeps/reactivates IDs; retires in-use, deletes unused; cleans old PDF after save | D1 |
| DELETE /subjects/:id/syllabus/draft | A | Discards draft and cleans up orphaned draft PDF | D1 |
| GET POST /batches, GET PATCH /batches/:id | A writes; T, S, P scoped | Teaching, capacity, lock rules | D2,D3 |
| PUT /batches/:id/slots | A | Effective-dated slots (`validFrom >= today`), clash checks, availability warning, optimistic `revision` | D3 |
| GET /batches/:id/progress | A, T, S, P (scoped to own subjects) | Dynamic progress & forecast (coverage notes staff only; missed topics deferred to Section 4) | D3 |
| PUT /batches/:id/previously-covered, PUT /batches/:id/subject-targets | A | Backfill coverage & per-subject target dates | D3 |
| GET /enrollments, POST /enrollments | A | Batch full; already active this year | D2 |
| GET /enrollments/:id/fee-impact | A | Previews invoices cancelled, closed at paid amount, or kept overdue before transfer/promote/withdraw | B4,J1 |
| POST /enrollments/:id/move | A | Transfer or promote in one transaction (serialized via `feeLockSeq`, applies fee transitions) | B4,J1 |
| POST /enrollments/:id/close | A | Withdraw with reason; cancels future unpaid & closes future part-paid invoices (`feeLockSeq`) | B4,J1 |
| GET POST /events, PATCH DELETE /events/:id | A writes; All read | `blocksClasses` cancels/restores unlogged lectures & affects forecast | D4 |
| GET POST /leaves, GET PATCH /leaves/:id | T applies (today+); A records past & decides | Max 60d, no overlap, conditional status transition, affected-classes preview; reason admin/self only | C3 |
| GET /lectures/needs-cover | A | Dynamic future needs-cover + separate started unlogged leave list | C4 |
| POST /lectures/:id/cover, POST /lectures/cover/bulk | A | Assign/replace/remove substitute or cancel (`cancelledByLeaveId`); serialized via `scheduleLockSeq`; idempotent notices | C4 |
| GET /lectures/:id/students | A, assigned/sub T | Taking students only; substitute sees until logged or 48h after end | C4 |

## 5. Lectures and Attendance

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET POST /lectures, GET PATCH /lectures/:id | A writes; T, S, P read | Extra classes, reschedule (keeps original cancelled + creates linked extra), admin-only logged cancel/restore | D3,D4,F2,F3 |
| PUT /lectures/:id/coverage | T (assigned/sub), A | After `startAt` only; `topics` or `noNewTopic` + note (notes staff only) | D3 |
| POST /lectures/:id/report-cancelled | T (assigned/sub) | Reports past unlogged class did not happen | D3 |
| POST /lectures/:id/confirm-cancel-request | A | Approves/rejects teacher cancellation report | D3 |
| POST /lectures/:id/start, /end | T (assigned/sub) | Start 10m before, restartable before `endAt`, end deletes room & bumps `roomEpoch` | F1 |
| POST /lectures/:id/join | A, T, S | Short-lived LiveKit token; eligible only; students/admin `canPublish:false`; parents `403` | F1 |
| GET /lectures/:id/live | A, T, S | Current live status, hands, chatDisabled, REC; checks auto-end on read | F1 |
| POST /lectures/:id/hand | S | Raise/lower hand | F1 |
| POST /lectures/:id/participants/:userId/mic | T (assigned/sub) | Grant/revoke microphone ONLY | F1 |
| POST /lectures/:id/mute-all | T (assigned/sub) | Mute all student mics | F1 |
| POST /lectures/:id/participants/:userId/remove | T (assigned/sub) | Remove & block rejoin (re-kicked if reconnecting with old token) | F1 |
| POST /lectures/:id/chat-toggle | T (assigned/sub) | Enable/disable live class chat | F1 |
| POST /lectures/:id/recording-state | T (assigned/sub) | Atomic single-recorder lock (`409 RECORDING_ALREADY_ACTIVE`) & `REC` flag | F1,F5 |
| POST /lectures/:id/youtube | T, A | Mid-class live YouTube backup (marks suggestions incomplete, no absent suggestions) | F2 |
| GET PUT /lectures/:id/recording-links | A, T write; eligible S read | Ordered YouTube recording parts (separate from live backup); one-time notice; 24h reminder | F3,F5 |
| GET PUT /lectures/:id/attendance | T (assigned/sub), A | Whole list in one transaction; `expectedRevision` `409`; 48h teacher window, admin anytime; historical `[from, to)` roster + retained rows | E1,E4 |
| GET /attendance | A, T, S, P | Percentage by subject & overall across transfers; unmarked excluded; `null` = "No classes yet"; low-attendance list | E2 |
| GET /attendance/missed-topics | A, T, S, P | Missed (`absent` / `joined_later`), `unknown` (unmarked), and `previouslyCovered` separately; student's taken subjects only | E2,E3 |
| GET /lectures/recordings | A, T, S (P: 403) | Subject/topic/date/search filters; active batch incl. before join, old batch `[from, to)`; archived kept viewable | F3 |
| POST /lectures/videos, PATCH DELETE /lectures/videos/:id | A, T (uploader only) | Multi-batch YouTube video; excluded from timetable/attendance/syllabus/forecast; soft delete hides & keeps history | F3 |
| POST /lectures/:id/recording-report | A, T, S | Reports unavailable/non-embeddable video to teacher (24h dedupe) | F3 |
| GET POST /lectures/:id/markers, DELETE /lectures/:id/markers/:markerId | GET: A, T, S (P: 403); write: assigned/sub T (uploader for `video`), A | Timestamp markers keyed by `youtubeId`; max 30 per `youtubeId` & unique `timeSec` enforced atomically; replaced video hides old markers | FE6 |
| GET PUT /lectures/:id/progress | S (P: 403) | Per-part resume, anti-skip merged `watchedRanges`, monotonic `durationSec`, rate limited | F4 |
| GET POST /lectures/:id/polls, PATCH /polls/:pollId | T (A close) | 2-6 options, one open poll at a time, auto-closed on End Class (stays closed on restart) | F6 |
| POST /lectures/:id/polls/:pollId/vote | S (in live class) | Atomic single vote; eligible in-room students only; results revealed after closing | F6 |
| GET POST /bookmarks, DELETE /bookmarks/:id | A, T, S (private) | Keyed by `youtubeId` (reorder-safe; `available:false` if replaced); answers hidden until attempted | F7,G7 |

## 6. Study and Tests

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET POST /materials, PATCH DELETE /materials/:id, GET /materials/:id/files/:index | T, A write; S read (P: 403) | Same access rules as recordings; uploader/admin edit/hide; short-lived links; magic-byte verified | G1,G6 |
| GET POST /assignments, GET PATCH DELETE /assignments/:id, GET /assignments/:id/files/:index | T (current subject teacher), A write; S, P read | Multi-batch all-or-nothing; archive if submissions exist; extend recalculates `isLate`; substitutes `403` | G2 |
| PUT /assignments/:id/submission | S (active enrollment) | One replaceable until graded; server `isLate`; bumps `revision`; left batch `403` | G2 |
| GET /assignments/:id/submissions | T (current subject teacher), A | Filter by `submitted|late|missing|graded|optional|returned` | G2 |
| PATCH /submissions/:id, POST /submissions/:id/return, GET /submissions/:id/files/:index | T (current subject teacher), A; S/P download own | `expectedRevision` `409`; marks `0..maxMarks` max 2 decimals; notifies student & parent | G2 |
| GET POST /questions, PATCH DELETE /questions/:id, GET /questions/:id/image | T (active `batch.teaching`), A (S/P: 403) | Supports `single`, `multiple`, `truefalse`, `numerical` (exact BigInt 6-decimal), `fillblank` (Unicode NFC, Gujarati/Hindi safe), `descriptive` (plain text + private `modelAnswer`, `maxLength` 100–5000). Draft-only used edits in place; published/attempted retires & copies in tx preserving all new fields including `modelAnswer`; DELETE retires; JPG/PNG <=5 MB private image | G3,G4,I4,FE5 |
| GET /questions/template, POST /questions/import | T (active `batch.teaching`), A | RFC-4180 CSV (`csv-parse`), max 500 rows, preview/commit, duplicate & row error checks; supports legacy 12-col MCQ CSV and 18-col CSV (accepts `tolerance` or `numericalTolerance`) | G3,FE5 |
| GET POST /tests, GET PATCH /tests/:id, POST /tests/:id/publish, GET /tests/:id/questions/:questionId/image | T (active `batch.teaching`), A write; S, P read | Optional `sections` (shuffle stays within each section; no section timers); `kind: 'dpp'|'daily'` blocks `descriptive` server-side (`DESCRIPTIVE_NOT_ALLOWED`). Draft->publish fits window; published with 0 attempts editable/unpublishable (notifies students); locked after first attempt except extending `closesAt` before it passes; never leaks answers/keys/`modelAnswer`/explanations before close or across open tests | G5,G6,FE5 |
| POST /tests/:id/attempts | S | Start or resume `in_progress` with stored within-section shuffle order & `clientSeq`; late joiner optional; left student cannot start (may finish active attempt) | G5,FE5 |
| PATCH /attempts/:id | S | Out-of-order-safe per-question `clientSeq` autosave for `selected`, `numericAnswer` (accepts incomplete text up to 20 chars), and `textAnswer`; 5s grace after deadline; auto-submits after grace | G5,FE5 |
| POST /attempts/:id/submit | S | Exact integer-hundredths & BigInt numerical scoring (incomplete/invalid numerical = unanswered `0`, no negative; blank descriptive = auto-`0`; descriptive never incurs negative marks); sets `gradingStatus: 'pending'` and `score: null` if any non-blank descriptive answer awaits marking; 5s grace; safe/idempotent repeat submit | G5,FE5 |
| GET /attempts/:id | S, P, T, A | Lazy auto-submit past deadline+grace (sets `gradingStatus` & `score`); shows `"Marking pending"` while pending; answers/keys/`modelAnswer`/feedback/explanations strictly after close AND no other open test contains the question | G5,G8,FE5 |
| GET /tests/:id/results | T, A | Attempt statuses, section-wise `maxMarks`, ranks/avg/high/low held while ANY attempt has `gradingStatus === 'pending'`, topic accuracy (voided excluded) | G8,G9,FE5 |
| GET /tests/:id/manual-grading | T (current subject batch only), A | Manual marking queue; opens only after `closesAt` (`409 TEST_STILL_OPEN`); teachers see only batches where they currently teach `test.subjectId`; shows student plain-text answer, `modelAnswer`, and blank auto-`0` status | FE5 |
| PATCH /attempts/:id/manual-grade | T (current subject batch only), A | Atomic manual marking (`0..maxMarks`, 2 dec) + feedback sharing `gradingRevision` with regrade/void (`409 GRADING_REVISION_CONFLICT`); opens only after `closesAt`; full=`true`, `<half`=`false`, middle=`null`; notifies student & linked parents (`test_graded` / `test_score_updated`) | FE5 |
| PUT /tests/:id/results | T (active `batch.teaching`), A | Offline exam marks (`0..maxMarks`, 2 dec) or absent; draft->publish requires all roster marked; post-publish edits notify changed only | G9 |
| POST /tests/:id/regrade | T, A | Correct key (`single`/`multiple`/`truefalse`/`numerical`/`fillblank`, blocked for `descriptive`) or void/unvoid question (excludes from `effectiveMaxMarks`; "not scored" if none left); shares `gradingRevision` atomically with manual grading; `alsoUpdateBank` retires & copies preserving all new fields; notifies changed completed scores only | G5,FE5 |
| PUT /batches/:id/auto-daily-quiz | T (active `batch.teaching`), A | Toggle auto daily quiz per `(batch, subject)` (questionCount, avoidRepeatDays, difficulty); never deletes attempted quiz | G6 |
| POST /tests/dpp/from-today | T (active `batch.teaching`), A | One-step untimed DPP from today's logged lecture topics; warns on duplicate same day; default close +3 days | G6 |
| GET /performance | S, P, T, A | Quiz streak, separate Assessment & Daily Quiz leaderboards (Top 10 incl. ties at 10th + own rank, strict privacy, no N+1), subject/topic accuracy | G6,G8,G9 |
| GET /performance/report-card | S, P, T, A | Unicode PDF report card: tests, offline exams, quizzes & attendance across batch transfers (never reveals open work) | G8,G9 |
| GET /gamification/rules | All | Single-source XP weights, badge definitions & earn rules | FE2 |
| GET /gamification/me | S | All-time XP breakdown, dynamic badges, quiz streak (empty attempts excluded) & `"XP in this batch"` leaderboard (names + XP only) | FE2 |
| GET /gamification/students/:studentId | A, T (active batch), S (self), P (own child) | Student's all-time XP & badges only (parents never get classmate leaderboard or competitions) | FE2 |
| GET /gamification/batches/:batchId/leaderboard | A, T (own batch), S (active member); P: 403 | `"XP in this batch"` Top 10 + ties at 10th + own entry (from join date; zero IDs/contacts) | FE2 |
| GET POST /competitions | GET: A, T, S (P: 403); POST: A | Same course & academic year, 2+ distinct active batches, `startDate >= todayIST`; batch avg XP per eligible student (>= half competition days) | FE2 |
| GET /competitions/:id | A, T, S (participating batch); P: 403 | Provisional live standings or saved finalised snapshot; warns admin of unmarked classes; notes batches with more classes/work can earn more XP | FE2 |
| POST /competitions/:id/finalise, POST /competitions/:id/cancel | A only | Finalise requires `todayIST > endDate`, no open counted tests & no unpublished offline exams inside window; auto-submits expired attempts first; atomic conditional updates (`409` on race) | FE2 |
| GET /ptm/teachers | P (for `?childId=`) | Current teachers teaching that linked child | FE3 |
| GET POST /ptm/slots, DELETE /ptm/slots/:id | GET: A, T, P (S: 403); POST/DEL: T (self), A | Rejects past, classes, substitute duty, approved leave & un-generated future timetable clashes (`scheduleLockSeq`) | FE3 |
| POST /ptm/slots/:id/book | P only | Rechecks teacher/leave/classes/timetable & refuses conflictWarning; atomic slot lock + sorted `ptmLockSeq` prevents double-book & child/parent overlap | FE3 |
| POST /ptm/slots/:id/cancel, POST /ptm/slots/:id/complete | Cancel: P (own), T (own), A; Complete: T (own), A | Parent cancel keeps cancelled doc & creates fresh available slot if conflict-free; auto-cleanup on leave, reassign, transfer, withdraw, unlink & deactivation | FE3 |
| GET /id-cards/me, GET /id-cards/me/pdf | S | Auto-issues ONLY if student has never had any card (`409` after revocation); PDF with Noto fonts, logo, safe photo fallback & random-token QR | FE12 |
| GET /id-cards/students/:id, POST .../issue, POST .../reissue, GET .../pdf, POST /id-cards/:id/revoke | A only | Atomic revoke & reissue; old QR stops working immediately | FE12 |
| GET /id-cards/verify/:token | A, T (`401` guest, `403` S/P) | Live check: active card, active student, active enrollment & `academicYear` match (`expired` otherwise); teacher-safe fields | FE12 |
| GET /performance | S, P, T, A | Streak, subject analysis, report card, leaderboard | G6,G8,G9 |

## 7. Doubts, Smart Features and Communication

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| POST /doubts/similar | S, T, A (P: 403) | Registered before `/:id`; text in POST body; returns cleaned shared matches (same topic OR >= 2 shared Unicode meaningful words); open-test copy-chain & source-status guards on every read; non-blocking | FE7 |
| GET /doubts/shared, DELETE /doubts/shared/:sharedId | T (current subject/batch), A | Shared cleaned list (no `sourceDoubtId` leaked); any current teacher of that subject/batch may unshare without opening private doubt | FE7 |
| GET /doubts/response-times | T (own), A (all by teacher/subject) | Calculated from `createdAt` to first `role==='teacher'` reply (credits replier even after reassignment); IST date filter; median, count, unanswered separately; no data = `null` | FE7 |
| POST /doubts/:id/share, DELETE /doubts/:id/share | Assigned T (still teaching subject/batch), A | Share/edit cleaned copy (`answered`/`resolved` only, zero PII/images/files, open-test copy-chain guard, race re-check); reopening/follow-up auto-unshares | FE7 |
| GET POST /doubts, GET PATCH /doubts/:id, GET /doubts/:id/images/:index | S creates (max 3 private JPG/PNG <=5 MB); T (assigned, oldest first), A (P: 403) | Auto-assigns to subject teacher; editable only before first reply; blocks "Ask about this" on open-test questions; 48h unanswered & teacher-on-leave flags; teacher change moves pending/assigned/answered doubts | H1,H2 |
| POST /doubts/:id/replies, PATCH .../:replyId, POST /doubts/:id/resolve, GET .../replies/:replyId/file | S, assigned T, A | Teacher reply -> answered; student follow-up (even on resolved) reopens to assigned; ONLY owner marks helpful; owner or admin resolves; auto-resolve ONLY answered after 7 quiet days | H1,H2 |
| GET /revision | S own; T/A batch view | Weak topics from closed tests (non-offline/revision, voided excluded) & doubts; recalculated after regrade/void; first due after 2 days (no "Practice now"); intervals 2, 4, 7, 15 days -> mastered | I1,I2 |
| POST /revision/quiz | S | One open revision quiz per student; never uses draft/unclosed/unapproved questions; excluded from rank/leaderboard/streaks; <3 safe Qs returns notes & recordings | I1 |
| POST /revision/dpp | T (own subject), A | Creates untimed DPP targeting weak topics of a batch (approved active questions only) | I2 |
| GET /ai/status | All | Reports `enabled` (`aiEnabled` defaults false), limits, 18+ eligibility & active-test block | I3,I4 |
| POST /ai/chat | S | `aiEnabled` ON required (503 when OFF); 18+ DOB gate; blocked during active test; zero PII; rejects client `system` role; distress guard returns only Tele-MANAS 14416 & 112 (model also instructed for any language); student/global daily limits & retries | I3 |
| POST /ai/questions | T (active subject), A | `aiEnabled` ON required; max 10; schema validated, server-shuffled options, duplicate check; saved `source:'ai', approved:false` (blocked from all tests/quizzes/DPPs/revision until approved) | I4 |
| POST /questions/:id/approve | T (active subject), A | Approves an AI-generated draft question so it may be used in tests, quizzes, DPPs, or revision | I4 |
| GET /conversations, GET /conversations/contacts, POST /conversations | S, T, P, A | Batch group (current members; student sees from joining date), ST/PT only with active teaching relationship; NO student-to-student DM; relationship-end matrix enforced | H3,H5 |
| GET POST /conversations/:id/messages, POST /:id/read, DELETE .../:messageId, GET .../file | Members (A/batch T delete) | Plain text + private JPG/PNG/PDF <=5 MB; `?before`/`?after` cursor paging & dedupe; 5/10s rate limit; 1 unread notice per conv; no teacher delete in direct chats; deleted/reported kept in `deletedTextBackup` for admin | H3,F1 |
| POST /conversations/:id/settings, POST /:id/mute | Batch T, A | Toggle `teachersOnly`, mute/unmute student in batch chat | H3 |
| POST /conversations/:id/messages/:messageId/report, GET/PATCH /conversations/reports | Any member reports; A ONLY reviews | Reporter identity admin-only; teachers get 403 on reports; limited +-2-message context | H3 |
| GET POST /announcements, GET PATCH DELETE /announcements/:id | A, T write; All read | Teacher own active batches only (blocked from edit/delete after reassign); roles×batches intersection; edit sends no repeat notice; email opt-in off by default; soft-delete; new members see from joining date; sibling parent gets 1 notice | H4 |
| GET /notifications, GET /notifications/unread-count, POST /notifications/:id/read, POST /notifications/read | All | Own only; hides `email_only:*` dedupe markers; real-time Socket.IO `notification:new`; central email sender with category prefs, daily cap + security reserve, per-account pw-reset cap, dedupe & 1 transient retry | H4,H6,E3 |
| POST /tickets | Public (inquiry/admission), All (complaint/feedback) | Rate limit (5/15m) + honeypot; never reveals account existence; public ack email 1/addr/day never echoing message; complaints strictly sender & admin | A6,H7 |
| GET /tickets, GET /tickets/:id, POST /tickets/:id/replies, PATCH /tickets/:id | A; users see own | Teachers never see others' complaints (incl. about teachers); admin sees duplicate-pending & existing student/parent flags | A6,H7 |
| POST /tickets/:id/approve, POST /tickets/:id/reject | A | Single tx: conditional claim (409 double approve), refuses archived course, reuses duplicate-student & existing-parent checks, records consent, optional batch enrol w/ atomic capacity rollback, student-no-email sends creds to parent, temp passwords never logged | A6 |
| GET /public/courses | Public | Active course `{id, name, stream, medium}` list for online admission form | A6 |

## 8. Fees

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET POST /fee-plans, PATCH /fee-plans/:id | GET: A, Acc; writes: A (T: 403) | Unique instalment nos, ordered due dates, sum matches total; locked once invoices exist | J1,FE9 |
| POST /invoices/generate | A, Acc | Idempotent; single or batch bulk; concession rounding on last instalment; late joiner +7d; refuses plan change after payment | J1,FE9 |
| GET /invoices, PATCH /invoices/:id | GET: A, Acc, S/P own; PATCH: A (T: 403) | Live IST fine calculation; earlier-batch dues visible; accountant receives only student name, admissionNo, batch; extra discount & fine waive require reason | J1,J4,J5,FE9 |
| GET /invoices/defaulters | A, Acc | Calculated overdue principal or unpaid fine, including inactive students (admin only sees phone/status; accountant gets name, admissionNo, batches only) | J5,FE9 |
| GET /invoices/not-billed | A, Acc | Active enrollments without a fee plan (accountant gets name, admissionNo, batch only) | J1,FE9 |
| POST /payments/order | S, P | Test mode only (`rzp_test_*`); server computes amount (min ₹1, partial ok, never above due); double-click reuses open order; pending never alters balances | J2 |
| POST /payments/verify | S, P | HMAC check + Razorpay API fetch (order, amount, currency, captured); single idempotent settler; excess stored unallocated | J2 |
| POST /payments/webhook | Razorpay | Raw body HMAC, exempt from normal rate limit; dup/unknown returns 200; temp error returns 5xx; out-of-order safe | J2 |
| POST /payments/orders/:id/check-status | A, S, P own | Fetches order payments from Razorpay for closed browsers/localhost; settles if captured | J2 |
| POST /payments/:id/resolve-unallocated | A | Apply excess to open invoice (no second receipt) OR mark refunded with ref; never both, never twice | J2,J3 |
| POST /payments/offline/preview | A, Acc | Oldest-first, fine-first preview as of `paidDate` with `allocationToken` | J2,J4,FE9 |
| POST /payments/offline | A, Acc | Cash/UPI/Bank; `Idempotency-Key` (409 if reused with different details); `409 ALLOCATION_CHANGED`; FY receipt; backdate guard | J2,J4,FE9 |
| POST /payments/:id/reverse | A | Reverses once (`reversesPaymentId` unique); blocked if excess pending/applied/refunded; online reversal shows bookkeeping-only notice | J3 |
| GET /payments, GET /payments/:id/receipt | A, Acc; S, P own (T: 403) | History (accountant omits `studentUsername`) & PDF receipt (Unicode Noto fonts, ₹ symbol, REVERSED banner, unallocated line) | J3,J6,FE9 |
| POST /fees/reminders | A, Acc | Upcoming within next 3 days + overdue; 7d dedupe per invoice+stage; prefs; daily email cap; fault-isolated | J6,FE9 |
| GET /fees/students, GET /fees/batches | A, Acc | Minimal fee-desk pickers (student: `{id, name, admissionNo, activeBatchName}` only; batch: `{id, name, academicYear, status}` only) | FE9 |
| GET /reports/fees | A, Acc (T: 403) | Daily, monthly, FY (Apr–Mar), by method, outstanding by batch; reversals on own date; unallocated shown separately; formula-safe CSV | J7,K5,FE9 |

## 8b. Salaries & Teacher Activity (Section 9.6)

> Central deny-by-default guard inside `auth` middleware (`server/src/config/accountantAllowlist.js`) restricts `accountant` strictly to an explicit `(method, path)` allowlist; every other authenticated route (including future routes) returns `403`. Public `POST /tickets` (inquiry/admission) remains unauthenticated. Broadcast announcements exclude `accountant`. Socket.IO denies `class:join`, `chat:join`, and `chat:send` for `accountant`.

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET /salaries/teachers | A, Acc | Minimal picker `{id, name, status}` incl. inactive teachers (no contacts/docs) | FE4,FE9 |
| GET /salaries, GET /salaries/:id | A, Acc, T (own `paid` only) | `Cache-Control: no-store, private`; teachers never see `draft`, `reversed`, or other teachers | FE4,FE9 |
| POST /salaries, PATCH /salaries/:id, DELETE /salaries/:id | A, Acc | Integer paise, server-computed `net >= 0`, no future months, inactive teacher allowed; partial unique `(teacherId, month)` for `draft`/`paid`; paid/reversed immutable (`409`); no amounts in `activityLogs` | FE4,FE9 |
| POST /salaries/:id/pay | A, Acc | Atomic conditional `draft -> paid` (double-click safe `409`); optional `Idempotency-Key`; permanent `LN-SAL-FYxxxx-xx-0001` slip number; `salary_paid` notice with no amount | FE4,FE9 |
| POST /salaries/:id/reverse | A, Acc | Atomic conditional `paid -> reversed` with required reason; frees `(teacherId, month)` for replacement | FE4,FE9 |
| GET /salaries/:id/slip, GET /salaries/export | Slip: A, Acc, T (own `paid`); CSV: A, Acc | Unicode PDF slip (`REVERSED` banner when reversed) & UTF-8 BOM formula-safe CSV; `Cache-Control: no-store, private` | FE4,FE9 |
| GET /teachers/performance, GET /teachers/:id/performance | All: A; Own: T (Acc: 403) | Live-calculated (classes held, attendance & topics on time within 48h after window ends or already on time, doubt response median via `getDoubtResponseTimes`, live marking pending); excludes admin-marked/logged, approved leave (even w/o sub), and classes covered by subs; edits never turn on-time late; no ranking, no overall score, no salary link, `null` -> `"No data"` | FE4 |

## 9. General

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| GET /dashboard | All | One call, content by role (`?childId=` for parent strictly via `studentProfile.parentIds`); watermark-bounded catch-up to today for lectures/auto-quizzes/revision; per-section `Promise.allSettled` boundary with generic error message only; teacher receives zero fee data; attendance chart Present & Absent only | K1,K2,K3,J5 |
| GET /users/:id/history | A, T, S (`me`/own), P (`studentProfile.parentIds`) | Cross-year batches, attendance, closed/published tests & exams only; teacher scoped strictly to subjects currently taught to that active student; remarks never to student, `visibleToParent` only to parent | B3 |
| GET /search | A, T | Min 2 chars, escaped regex, Gujarati/Hindi NFC safe; teacher scoped strictly to active batches/subjects & parent names only (no dob/address/private contacts/docs/consent) | K4 |
| GET /users/import/template, POST /users/import/preview, POST /users/import/commit | A | UTF-8 BOM template, 500-row cap, duplicate warnings with explicit `allowDuplicateRowIndices`, chunked commit w/ one-time passwords (never logged), resume skips existing & lists `needsPasswordReset`, bulk email off by default | K5,B1 |
| GET /reports/students, /reports/attendance, /reports/performance | A, T (`fees`: A only) | Filters, Excel-safe UTF-8 BOM CSV (`\uFEFF`), formula-injection escaping, `report.export` audited; teacher has no private contacts/dob/address/parent/concession; performance exports closed & published work only | K5 |
| GET /public | Public | Plain-text institute branding, logo URL, contact, timings, and active courses grouped by `medium` (no private data, no invented reviews/counts) | K7 |
| GET PATCH /settings | A | Institute settings (`lowAttendancePercent`, default 75; changing threshold does not trigger immediate alert burst) | K7,E3 |
| POST /uploads/sign | All logged in | File type and size limits | B2,G1 |
| GET /activity-logs | A | Read only | K9 |

## 10. Real-Time Events (Socket.IO)

| Event | Use |
|---|---|
| chat:message | New message in a joined conversation |
| class:status | Class started or ended |
| class:hand | Raise or lower hand |
| poll:update | Poll opened, closed or new count |
| notification:new | New notification for a user |

The socket checks the login token and allows joining only rooms the user belongs to.

## 11. Refunds & Backups (Prompt 9.7 — FE10, Admin Only)

Accountant and all non-admin roles receive `403 FORBIDDEN` on every route below (enforced by both `requireRole('admin')` and the central accountant allowlist).

| Endpoint | Who | Checks and errors | IDs |
|---|---|---|---|
| POST /payments/:id/refund/preview | A | Test-mode (`rzp_test_*`) captured online payments only; caps `unallocated_only` and `allocated` separately; previews live invoice reopenings, `closedAtPaidAmount`, and current IST late fines | FE10 |
| POST /payments/:id/refund | A | Requires `Idempotency-Key` (`409` on payload mismatch); reserves pending hold atomically under `feeLockSeq` before single Razorpay call (no blind retry); returns `202` on timeout/5xx; blocks when reversal exists (`409`); live invoice updates applied only on `processed` | FE10 |
| GET /payments/:id/refunds | A | Lists payment refunds + separated summary (`manualExcessRefunded`, `unallocatedGatewayRefunded`, `remainingExcess`, `remainingAllocated`, `dashboardExternalAmount`, `safeOverallCap`) | FE10 |
| GET /refunds | A | Paginated refunds list (`status`, `origin`, `studentId`, `needsReconcile`, `fromDate`, `toDate`) | FE10 |
| POST /refunds/:id/check-status | A | Fetches refund by `razorpayRefundId` or scans `fetchMultipleRefund` matching `receiptTag`; confirmed `processed` applied once even if previously marked `failed` | FE10 |
| POST /refunds/:id/mark-failed | A | Timed-out pending refunds without `razorpayRefundId` only, after prior not-found check and 15-min wait, with `confirm: true`; runs one final Razorpay check first | FE10 |
| POST /payments/webhook | Public (HMAC) | Extended for `refund.created`, `refund.processed`, `refund.failed`; dedupes `X-Razorpay-Event-Id`; never downgrades `processed`; dashboard refunds on our payments are flagged (`origin: 'dashboard'`, `needsManualReconcile: true`) and notify admins | FE10 |
| GET /backups, GET /backups/:id | A | Status, retention, key fingerprint (never the key), last success/failure, limits & recent runs | FE10 |
| POST /backups/run | A | Triggers manual compressed + AES-256-GCM encrypted backup to private Cloudinary raw chunks (`<= 8 MB`) + encrypted `manifest.enc`; `409` if already running; `503` if key missing | FE10 |

*(Prompt 9.8 refinements: `GET /gamification/me` and `GET /gamification/batches/:id/leaderboard` cap displayed tied top-10 names at 10 rows and return `tiedMoreCount` while always returning `myEntry`. `GET /tests/:id/results` returns `questionStats[].attempted` counting submitted answers even while marking is pending, alongside `pendingMarking` so pending answers never appear as `Attempted: 0` or inflate/deflate `accuracyPercent`. Section 9.5 / FE1 live whiteboard & PDF sharing moved to future scope.)*
