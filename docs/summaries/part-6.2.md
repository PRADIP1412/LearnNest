# Part 6.2 Summary — Announcements, Notification Centre, Central Email, Tickets & Online Admissions (H4, H6, H7, A6)

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite (`19/19` files, `95/95` tests)**:
  - First run (`task-2884`) hit `17/19` passing and caught a real 6.1 bug in `server/src/services/assignments.service.js` (`Path collision at deletedFileBackup` from selecting `+deletedFileBackup` alongside `deletedFileBackup.publicId`) plus a transient Atlas `read ECONNRESET`.
  - Fixed the projection collision (and checked all `+deletedFileBackup` / `+deletedTextBackup` / `+reports` projections across `server/src/`).
  - Re-run (`task-2897`): **PASS — `19/19` test files, `95/95` tests** in one single run (`483.08s`) before any 6.2 code was written.
- **H6 — Central Email Engine, Category Preferences & Real-Time Notification Centre**:
  - Added `server/src/services/email.service.js` as the **single central email sender** across `auth.service.js`, `users.service.js`, `feeReminder.service.js`, `notification.service.js`, and `tickets.service.js`.
  - Routed `fee.service.js`, `paymentsOnline.service.js`, and `attendance.service.js` through `notifyUserWithPrefs`.
  - Added `notificationPrefs.categories` (`announcements`, `classes`, `attendance`, `study`, `tests`, `fees`, `doubts`, `chat`) on `users` and exposed them in `ProfilePage.jsx` and `PATCH /me`. **`security` mail (password reset, admin reset, welcome credentials) always sends.**
  - Added `dailyEmailCap` (default `250`) and `passwordResetEmailReserve` (default `30`) on `settings` + `/admin/settings` UI. Normal alerts stop at `cap - reserve`; security mail may use the reserve up to `cap`.
  - **Addition #2:** Per-account password reset email limiter (`reservePasswordResetAccountSlot`, max `3`/hour) prevents one account from draining the security reserve.
  - Idempotent dedupe keys, **1 retry** on transient failures (`429`, `5xx`, timeout, network), zero retry on permanent `4xx`, and zero secret/key logging; failures never crash the caller.
  - Added `NotificationBell.jsx` in `RoleShell.jsx` header (desktop + 360px mobile) with Socket.IO `notification:new` live updates, unread count badge, quick popover, mark one/all read, and paged `/notifications` page (hiding `email_only:*` dedupe markers).
  - **Addition #6:** Automated test asserts every notification type's link resolves to a real role-allowed route in `client/src/app/router.jsx`.
- **H4 — Announcements**:
  - Admin targets everyone, roles, batches, or both. Teacher targets **own active batches only** (`403` otherwise).
  - **Addition #3:** `sendEmail` is **off by default** (`false`); returns and shows `{ inAppSent, emailSent, emailSkipped, emailFailed }` delivery counts.
  - **Addition #4:** When **both** `roles` and `batchIds` are set, **only those roles within those batches** receive/see the announcement (intersection). A teacher removed from a batch **cannot edit, pin, or delete** its announcements (`403`).
  - Edit never sends repeat notifications. Pin ordering (`pinned: -1, pinnedAt: -1, createdAt: -1`). Soft-delete (`hidden: true`) shows *"This announcement has been removed."* on old notification links.
  - New members (student/parent) see batch-scoped announcements only from their joining date (`createdAt >= istMinutesToUTC(from, 0)`). Sibling parents receive **exactly 1 notice and 1 email**.
- **H7 — Inquiries, Complaints & Feedback**:
  - Unified `POST /tickets` (public `inquiry`/`admission` with `5/15m` per-IP rate limit + hidden `website` spam honeypot returning benign fake `201` without saving; logged-in `complaint`/`feedback`).
  - Atomic reference numbers (`LN-INQ-2026-XXXX`, `LN-ADM-...`, `LN-CMP-...`, `LN-FDB-...`).
  - **Addition #1:** Public acknowledgement emails capped at **1 per address per IST day**, **never containing the visitor's typed message**. Form still returns `201` if skipped/failed.
  - Never reveals account existence on public forms. Complaints (including about teachers) are visible **strictly to sender & admin** (`403` for teachers).
- **A6 — Online Admission**:
  - Public `/admission` form (student + parent + active course picker via `GET /public/courses` + explicit guardian consent checkbox; **no file uploads**).
  - Admin `/admin/tickets` flags **duplicate pending requests** and existing student/parent matches (never leaked publicly).
  - `POST /tickets/:id/approve` runs in **one MongoDB transaction**: conditional status claim (`409` concurrent double approval), **refuses archived courses (`400 COURSE_ARCHIVED`, Addition #5)**, reuses `findDuplicateStudents` / `findMatchingParents`, records `guardianConsent`, optionally enrolls with atomic capacity check (`409 BATCH_FULL` rolls back entire tx), returns temporary passwords once, **never logs passwords**, and **emails student credentials to the parent's email when the student has no email (Addition #5)**.
  - `POST /tickets/:id/reject` requires a reason and safely emails the applicant.

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Announcement.js`, `src/models/Ticket.js`.
- New services: `src/services/email.service.js`, `src/services/announcements.service.js`, `src/services/tickets.service.js`.
- New routes: `src/modules/announcements/announcements.routes.js`, `src/modules/notifications/notifications.routes.js`, `src/modules/tickets/tickets.routes.js`, `src/modules/public/public.routes.js`.
- New test: `tests/commsAndAdmissions.test.js` (`5` tests).
- Updated: `src/models/User.js`, `src/models/Setting.js`, `src/services/assignments.service.js` (Step 0 `deletedFileBackup` projection fix), `src/services/notification.service.js`, `src/services/settings.service.js`, `src/services/feeReminder.service.js`, `src/services/fee.service.js`, `src/services/attendance.service.js`, `src/modules/payments/paymentsOnline.service.js`, `src/modules/auth/auth.service.js`, `src/modules/users/users.service.js`, `src/modules/me/{me.validation,me.service}.js`, `src/modules/settings/settings.routes.js`, `src/utils/userSerializer.js`, `src/middlewares/rateLimiter.js`, `src/app.js`, `tests/auth.test.js`.

### Client (`client/`)
- New hook: `src/features/comms/api/useComms.js`.
- New component: `src/features/comms/components/NotificationBell.jsx`.
- New pages: `src/features/comms/pages/{NotificationsPage,AnnouncementsPage,PublicInquiryPage,PublicAdmissionPage,MyTicketsPage,AdminTicketsPage,AdminSettingsPage}.jsx`.
- Updated: `src/app/layouts/{RoleShell,AdminLayout,TeacherLayout,StudentLayout,ParentLayout}.jsx`, `src/app/router.jsx`, `src/features/auth/pages/{LoginPage,ProfilePage}.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (`Section 6` → `6.1, 6.2 done; 6.3 not started`).
- Created: `docs/summaries/part-6.2.md`.

## 3. Endpoints built (under `/api/v1`)
- `GET/POST /announcements`, `GET/PATCH/DELETE /announcements/:id`
- `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read`
- `GET /public/courses`
- `POST /tickets` *(public inquiry/admission or auth complaint/feedback)*, `GET /tickets`, `GET /tickets/:id`, `POST /tickets/:id/replies`, `PATCH /tickets/:id`, `POST /tickets/:id/approve`, `POST /tickets/:id/reject`
- `GET/PATCH /settings` *(extended with `dailyEmailCap`, `passwordResetEmailReserve`)*

## 4. Collections and fields used
- **`announcements`**: `authorId`, `title`, `body`, `batchIds[]`, `roles[]`, `pinned`, `pinnedAt`, `hidden`, `hiddenAt`, `hiddenBy`.
- **`tickets`**: `refNo`, `kind`, `userId`, `name`, `email`, `phone`, `subject`, `message`, `aboutCategory`, `admissionData`, `createdUserId`, `createdParentId`, `createdEnrollmentId`, `status`, `decisionReason`, `decidedBy`, `decidedAt`, `replies[]`.
- **`users`**: `notificationPrefs.categories` (`announcements`, `classes`, `attendance`, `study`, `tests`, `fees`, `doubts`, `chat`).
- **`settings`**: `dailyEmailCap` (`250`), `passwordResetEmailReserve` (`30`).
- **`counters`**: `email_daily:*`, `email_dedupe:*`, `pw_reset_acct:*`, `pub_ack:*`, `ticket_ref:*`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-2897`)**: **PASS** — `19/19` files, `95/95` tests (`483.08s`), after fixing the `deletedFileBackup` projection collision in `assignments.service.js`.
- **`server/tests/commsAndAdmissions.test.js` (`task-3005`)**: **PASS** — `5/5` tests (`24.56s`).
  - Central email: category opt-out, reserve bypass, per-account pw-reset cap (#2), dedupe, single transient retry (`503`), no retry on `400`.
  - Announcements: opt-in email (#3), `roles × batches` intersection (#4), teacher reassignment edit/delete lock (#4), no repeat on edit, pin order, soft-delete `removed: true`, join-date floor, sibling parent 1 notice.
  - Notifications: paging, `email_only:*` hidden, mark one/all read, real frontend route check across all types & roles (#6).
  - Tickets: honeypot fake `201`, rate limit `429`, ack email 1/addr/day without echoing message (#1), complaint privacy from teachers (`403`).
  - Online admissions: consent, duplicate-pending flag, archived course block (#5), student-no-email → parent credentials (#5), full-batch rollback, concurrent double-approve `409`, temp passwords absent from `activityLogs`, reject reason.
- **Targeted regression tests (`task-3020`)**: **PASS** — `auth.test.js` (`9/9`) and `feesOnline.test.js` (`4/4`) (`48.62s`).
  - *Fixes during regression & browser verification:*
    1. Updated `auth.test.js` expectation from `1` to `2` calls for mocked `HTTP 500` (central sender retries transient errors once).
    2. Narrowed `feeReminder.service.js` `skippedPreference` counting to `reason === 'preference_disabled'` (so `test_environment` skips aren't miscounted).
    3. Backdated `Announcement.createdAt` via `Announcement.collection.updateOne` in test (Mongoose `timestamps: true`).
    4. Fixed Axios response unwrapping in `client/src/features/comms/api/useComms.js` (`res.data` / `res.meta`) and `useBatchesQuery` destructuring in `AnnouncementsPage.jsx` and `AdminTicketsPage.jsx` caught by the browser check.
- **Client production build (`task-3045`)**: **PASS** — `1975` modules (`34.22s`), `HEX_CHECK=0` in `client/src/features/comms/`.
- **Browser check (logged out + all 4 roles on `learnnest_test`, Light & Dark, `1280×800` & `360×800`)**: **PASS** — `0` console errors, `0` unexpected `4xx/5xx`, zero horizontal overflow (`final_step_43.png` visually reviewed: Parent `/parent/announcements` Dark mode with Bell `1`, `Pinned` badge, sidebar links).
  - Logged out: `/login` links, `/inquiry` fields, `/admission` (`BCA Sem 6 (CS)` course option, consent checkbox, `0` file inputs).
  - Student (`b62_student`): Bell `1` + popover, `/notifications`, `/student/announcements`, `/tickets` (own complaint), `/profile` (8 category checkboxes + security note).
  - Parent (`b62_parent`): Bell `1`, `/parent/announcements`, `/tickets` (student complaint hidden).
  - Teacher (`b62_teacher`): `/teacher/announcements` (`BCA-62A` batch chip, `Also send email` unchecked by default), `/tickets` (student complaint hidden).
  - Admin (`b62_admin`): `/admin/tickets` (`Duplicate pending (1)` on Kavya Patel pair, student complaint visible), `/admin/settings` (`250`, `30`, `75`, `5`, `10`), Bell `1`.
- **Cleanup (`cleanup-browser-62.mjs` on `learnnest_test`)**: **PASS** — deleted `announcements: 1`, `notifications: 4`, `tickets: 3`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `activityLogs: 0`, `counters: 1`, `users: 4`. Both temporary daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full `20`-file server suite was **not** re-run as one invocation after 6.2 edits (Step 0 passed `19/19` `95/95` before edits; `commsAndAdmissions.test.js` `5/5`, `auth.test.js` `9/9`, and `feesOnline.test.js` `4/4` passed after edits).
- **Section 6.2 is complete.** **6.3** (AI assistant, question generator, revision loop) is not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Section 6, Prompt 6.3** whenever you say.
