# Section 9.6 Summary — Accountant Role (FE9), Teacher Salary Records & Performance (FE4)

Branch: `enhancements` (never merged into `master`; no deployment; no new npm packages; `9.5` remains Pending).

## What Was Built

### 1. Accountant Role & Central Deny-by-Default Guard (FE9)
- Added `'accountant'` to `USER_ROLES` in `server/src/models/User.js`. Only `admin` creates, edits, resets password, activates, or deactivates accountants; deactivation increments `tokenVersion` and immediately kills REST & Socket.IO sessions.
- Created `server/src/config/accountantAllowlist.js` and enforced it centrally inside `server/src/middlewares/auth.js`: after JWT, active-status, and `tokenVersion` checks, an `accountant` may call **only** the explicit `(method, path)` allowlist — every other authenticated route (including any future route ever mounted) returns `403 FORBIDDEN`.
- Public `POST /tickets` (inquiry & online admission), `GET /api/v1/health`, `GET /api/v1/public`, `GET /api/v1/public/courses`, auth reset/login, and Razorpay webhook remain unauthenticated.
- Socket.IO (`server/src/sockets/index.js`) explicitly blocks `accountant` on `class:join`, `chat:join`, and `chat:send` (keeps `user:<id>` for own notifications).
- Fixed role fallthrough in `server/src/services/fee.service.js` (`getAllowedFeeStudentIds` previously returned `null` = admin for unknown roles).
- Scoped student fields returned to `accountant` on `invoices`, `defaulters`, `not-billed`, `payments`, and `receiptPdf.service.js` to **name, admission number, and batch only** (no `phone`, no `studentUsername`, no `studentStatus`, no `concessionPercent`).
- Added minimal pickers `GET /api/v1/fees/students` (`{ id, name, admissionNo, activeBatchName }`) and `GET /api/v1/fees/batches` (`{ id, name, academicYear, status }`).
- Updated `announcements.service.js` so broadcast announcements (`roles: []`, `batchIds: []`) explicitly exclude `accountant` from notifications and emails.
- Added accountant portal (`/accountant`, `AccountantLayout`, `AccountantDashboardPage`), role-scoped `AdminFeesPage` / `AdminStudentLedgerPage` (hiding plan create/edit/archive, `Unallocated`, `Reverse`, `Discount`, `Waive Fine`, and `phone`), `Accountants` tab/option in `UsersListPage` & `UserCreatePage`, and `RequireRole` array support guarding shared non-accountant routes in `client/src/app/router.jsx`.

### 2. Teacher Salary Records, PDF Slips & Safe CSV Export (FE4)
- New `Salary` model (`server/src/models/Salary.js`) in integer paise only (no tax, no real money transfer) with partial unique index `{ teacherId, month }` for `status $in ['draft', 'paid']` (reversed records free the slot for a replacement), sparse unique `slipNo`, `payIdempotencyKey` (`select: false`), and `reversesSalaryId`. Added `Salary.js` to `server/scripts/ensureIndexes.js` (**not** run against production `learnnest`).
- New `salaries.service.js`, `salarySlipPdf.service.js` (Unicode Noto fonts, `₹` amounts, `REVERSED` banner), and `salaries.routes.js` (`Cache-Control: no-store, private` on every response):
  - Inactive teachers allowed (for final/last month); future months strictly rejected (`400 FUTURE_SALARY_MONTH`).
  - Drafts editable/deletable; paid & reversed immutable (`409 SALARY_IMMUTABLE`).
  - Atomic conditional `draft -> paid` (`409 SALARY_ALREADY_PAID`), permanent FY slip number (`LN-SAL-FYxxxx-xx-0001` using `Counter` `{ key, value }`), optional `Idempotency-Key`, and `salary_paid` notification with **no amount**.
  - Atomic conditional `paid -> reversed` (`409 SALARY_ALREADY_REVERSED`) with required reason.
  - Teachers see strictly their own **`paid`** records only (no drafts, no reversed, no other teachers).
  - `activityLogs` record metadata only (`teacherId`, `month`, `status`, `paidMethod`, `paidDate`, `slipNo`, `rowCount`) — zero salary amounts in logs.
  - UTF-8 BOM formula-safe CSV export (`GET /salaries/export`).
- Client UI: `SalariesPage.jsx` (`/admin/salaries` and `/accountant/salaries`) and `TeacherSalaryPage.jsx` (`/teacher/salary`).

### 3. Live Teacher Performance Summary (FE4)
- New `teacherPerformance.service.js` and routes `GET /api/v1/teachers/performance` (admin, alphabetical, no ranking) & `GET /api/v1/teachers/:id/performance` (admin or own teacher; `403` for accountant & other teachers).
- Zero storage, zero overall score, zero ranking, zero link to salary; `null` renders `"No data"`.
- Preserved first-logged timestamps by adding `coverageEditedBy`/`coverageEditedAt` and `attendanceEditedBy`/`attendanceEditedAt` on `Lecture` and updating `attendance.service.js` and `lectures.service.js` so later edits never turn an on-time log late.
- Counts a class in on-time figures only after `endAt + 48h` has passed or if already logged on time (`inWindowPendingCount` shown separately).
- Excludes admin-marked attendance and admin-logged topics from the teacher's on-time denominator (`adminMarkedCount`/`adminLoggedCount` shown separately).
- Excludes classes falling on the teacher's approved leave even when no substitute was assigned (`onLeaveExcludedCount`), and shifts substitute-covered classes from original teacher to substitute.
- Reuses `getDoubtResponseTimes` from `doubts.service.js` and computes live `markingPending` on closed descriptive tests for currently taught active batches.
- Client UI: `TeacherPerformancePage.jsx` (`/admin/teacher-performance` and `/teacher/my-performance`).

## Verification Results

### Automated Tests
- Targeted run before full suite: `dashboardAndHistory` (`2/2`), `fees` (`6/6`), `feesOnline` (`4/4`), and `securityAudit81` (`5/5`) passed (`17/17`).
- Full 31-file server test suite (`npm --prefix server test`, single run):
  - **30/31 files passed (`145/146` tests)** in `995.41s`. The single failure was the test assertion in `enhancements96.test.js` checking notification `type: 'announcement'` instead of `'announcement_new'`.
  - After updating that assertion to `'announcement_new'`, `npm --prefix server test -- tests/enhancements96.test.js` passed **`4/4`** (`58.03s`).
  - Covers: programmatic Express 5 route-introspection sweep over all mounted routes + synthetic future route (`403` for accountant), public `POST /tickets` (inquiry & admission unauthenticated), role fallthrough guards, stripped student fields, `uploads/sign` `403`, broadcast announcement exclusion (`0` accountant, `1` teacher, `1` student), accountant deactivation killing session, inactive teacher salary + future month block, negative net block, duplicate/double-pay/reverse races, immutable paid, teacher paid-only visibility, zero amounts in logs/notices, PDF slip & CSV, performance 48h window, admin-marked exclusion, edit preserving first timestamp, approved leave without substitute exclusion, substitutes, marking pending, `"No data"` nulls, and strict privacy.
- 500-student dashboard benchmark observed in the full run: `admin warmMs 997ms`, `teacher warmMs 672ms`, `student warmMs 871ms`, `parent warmMs 934ms` (all under 2s).

### Client Build
- `npm --prefix client run build`: **passed** (`1m 4s`).

### Real Browser Check (`360×800`, Light & Dark on `learnnest_demo`, cleaned up afterwards)
- **Accountant (`demo_accountant`):** `/accountant` overview, sidebar limited to 4 items (`Dashboard`, `Fees & Receipts`, `Salaries`, `Profile`), direct URLs `/admin/users`, `/teacher/batches`, `/messages`, `/announcements` all redirected back to `/accountant`; `/accountant/fees` hid `New Fee Plan`, `Unallocated`, `Edit`/`Archive`, `Reverse`, and `phone`; `/accountant/salaries` marked `2026-12` draft (`₹27,000.00`) as `Paid` (`LN-SAL-FY2026-27-0001`).
- **Teacher (`demo_teacher`):** `/teacher/salary` showed only the paid `2026-12` slip with `PDF Slip` button; `/teacher/my-performance` showed `Classes Held: 1`, `Within 48h window: 1`, and `No data` with zero ranking, zero overall score, and zero salary link.
- **Admin (`demo_admin`):** `/admin/users` showed `Accountants` tab listing `Meera Accounts (Demo)`; `/admin/teacher-performance` showed teacher activity cards with zero ranking/overall score/salary link.
- Zero console errors and zero horizontal overflow at `360×800` in both Light and Dark themes. Temporary `[96DEMO]` records were deleted and demo servers stopped.

## Notes
- `docs/sample-syllabus.pdf` remains locally deleted and untracked/unstaged.
- `server/scripts/ensureIndexes.js` was updated to include `Salary.js` but was **not** run on the production `learnnest` database.
- `9.5` (live whiteboard/PDF annotation) remains Pending as requested.
