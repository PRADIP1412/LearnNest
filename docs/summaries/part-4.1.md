# Part 4.1 Summary — Attendance, Alerts & Missed Topics

## 1. Features done (IDs)
- **E1 — Class Attendance Marking & Locking**:
  - `GET /lectures/:id/attendance` and `PUT /lectures/:id/attendance` (`admin`, assigned `teacher`, or assigned `substituteTeacherId`).
  - Allowed only after class `startAt`; cancelled classes cannot be marked.
  - When a substitute is assigned, only the substitute or admin can view/mark attendance.
  - Teachers/substitutes can mark/edit until **48 hours after `endAt`**; admins can mark/edit anytime with activity log edit history.
  - Whole roster saved in one MongoDB transaction with optimistic concurrency (`expectedRevision`); concurrent editors get `409 REVISION_CONFLICT`.
  - **Historical roster (`[from, to)` + retained rows)**: includes students enrolled in the batch and taking the subject at the class date (`from <= date && (!to || date < to)`), **plus** any student with an existing attendance row for that lecture (never deleted or hidden by later transfers, withdrawals, or subject changes).
  - **Backdated enrolments**: a student added after a class was already marked appears with `savedStatus: null` (`backdatedAdded: true`), and the class remains saveable once marked.
  - **Effect on existing "logged" rules**: a class with `attendanceMarked: true` counts as logged alongside `coverageLogged: true` — blocks reschedule and substitute changes, keeps the class during blocking events/holidays with an `ATTENDANCE_CLASS_KEPT` warning, blocks shrinking batch dates over it, leaves substitutes intact when cancelling approved leave, and makes cancel/restore admin-only with confirmation warning.
- **E2 — Attendance Percentages, Low-Attendance Alerts & Threshold Setting**:
  - `GET /attendance`: marked, non-cancelled classes only; unmarked classes never count as absent. Zero marked classes returns `percentage: null` (displayed as `"No classes yet"`, never `0%`). Per-subject and overall totals span transfers within the academic year.
  - Absent notice sent in-app to student and linked parent(s); edits from absent ↔ present send the right notice (`attendance_absent` / `attendance_corrected`) with `dedupeKey` including `attendanceRevision` (so `Absent → Present → Absent` notifies each time).
  - Low-attendance alert state stored permanently in `counters` (`low_att_state:<studentId>:<subjectId>:<academicYear>`, **no `expiresAt`** — never in 90-day-TTL `notifications`). Fires once when falling below threshold (`lowAttendancePercent`, default `75`) after at least `lowAttendanceMinClasses` (`5`), and again only after recovery. Works even when `notificationPrefs.inApp === false`.
  - Cancelling or restoring a marked class recalculates percentages, alert state, and missed topics.
  - Minimal admin `GET /settings` and `PATCH /settings` for institute attendance thresholds; changing the threshold does **not** emit an immediate burst of alerts (applies on the next attendance change, cancel, or restore).
- **E3 — Missed Topics & Catch-Up**:
  - `GET /attendance/missed-topics`: topics completed in valid non-cancelled classes while the student was absent (`absent`) or before joining (`joined_later`), unless the student attended a class that completed that topic.
  - Scoped strictly to subjects the student takes (`enrollment.subjectIds`).
  - Lists `missed`, `unknown` (unmarked classes — never labelled missed), and `previouslyCovered` separately, each with class date for catch-up.
  - Cancelling or restoring a lecture removes or restores its topics from missed topics.
- **Frontend (all 4 roles, Calm Study Desk tokens, Light/Dark, `360px`)**:
  - Unified teacher quick-log screen (`QuickLogLecturePage`) combining **Attendance** and **Topics** tabs with `44px+` one-thumb Present/Absent toggles, explicit `48px` Save button, saved values preserved on reload/edit (never reset to "all present"), `backdatedAdded` unmarked indicator, and `409 REVISION_CONFLICT` refresh prompt.
  - Role views: `AdminAttendancePage` (Low Attendance list, threshold settings, Classes, Recent), `TeacherAttendancePage` (`Unmarked` / `Marked` lists), `StudentAttendancePage` & `ParentAttendancePage` (percentages, By Subject, Missed Topics & Catch-Up, Recent Classes).

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Attendance.js`, `src/models/Setting.js`.
- New services: `src/services/attendance.service.js`, `src/services/settings.service.js`.
- New routes: `src/modules/attendance/attendance.routes.js`, `src/modules/settings/settings.routes.js`.
- Updated models/app/config: `src/models/Lecture.js` (`attendanceMarked`, `attendanceRevision`, `attendanceMarkedBy`, `attendanceMarkedAt`), `src/app.js` (mounted `/api/v1/attendance` and `/api/v1/settings`), `vitest.config.js` (`testTimeout: 30000` for remote Atlas transactions).
- Updated modules/guards: `src/modules/lectures/{lectures.validation,lectures.controller,lectures.routes,lectures.service}.js`, `src/services/cover.service.js`, `src/modules/events/events.service.js`, `src/modules/batches/batches.service.js`, `src/modules/leaves/leaves.service.js`.
- New tests: `tests/attendance.test.js` (`4` tests).

### Client (`client/`)
- New feature module (`src/features/attendance/`):
  - `api/useAttendance.js`
  - `components/LectureAttendancePanel.jsx`
  - `components/MissedTopicsCard.jsx`
  - `pages/{AdminAttendancePage,TeacherAttendancePage,StudentAttendancePage,ParentAttendancePage}.jsx`
- Updated: `src/features/schedule/pages/QuickLogLecturePage.jsx`, `src/app/layouts/{Admin,Teacher,Student,Parent}Layout.jsx`, `src/app/router.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 4 → `In progress (4.1 done; 4.2, 4.3 not started)`).
- Created: `docs/summaries/part-4.1.md`.

## 3. Endpoints built (under `/api/v1`)
- `GET /lectures/:id/attendance` *(admin, assigned teacher or substitute)*
- `PUT /lectures/:id/attendance` *(admin, assigned teacher or substitute)*
- `GET /attendance` *(admin, teacher, student, parent — role-scoped)*
- `GET /attendance/missed-topics` *(admin, teacher, student, parent — role-scoped)*
- `GET /settings` *(admin)*
- `PATCH /settings` *(admin)*

## 4. Collections and fields used
- **`attendance`** *(new)*: unique `{ lectureId, studentId }`, indexes `{ studentId, date: -1 }` and `{ batchId, date: -1 }`.
- **`settings`** *(new)*: single `key: 'institute'` doc with `lowAttendancePercent` (default `75`), `lowAttendanceMinClasses` (default `5`).
- **`lectures`**: added `attendanceMarked`, `attendanceRevision`, `attendanceMarkedBy`, `attendanceMarkedAt`.
- **`counters`**: added permanent `low_att_state:<studentId>:<subjectId>:<academicYear>` entries (no `expiresAt`).
- **`notifications`**: `attendance_absent`, `attendance_corrected`, `low_attendance` (in-app only in 4.1).

## 5. Tests run, with real results
- **Step 0 full server suite (`task-1670`)**: `11/12` files, `71/72` passed (`255.13s`). Single failure: `tests/fees.test.js:198` hit default `15000ms` timeout on remote Atlas latency. Fixed by setting `testTimeout: 30000` in `server/vitest.config.js`.
- **Re-run `tests/fees.test.js` + `tests/attendance.test.js` (`task-1744`)**: **PASS** — **`2/2` files, `10/10` tests passed** (`85.68s`):
  - `tests/fees.test.js`: `6/6` passed (`40047ms`), including line `198` (`10252ms`).
  - `tests/attendance.test.js`: `4/4` passed (`32724ms`):
    1. `startAt` gate, cancelled block, substitute-only access, 48h window, admin anytime edit, concurrent `409 REVISION_CONFLICT`, and backdated student unmarked (`savedStatus: null`, `backdatedAdded: true`) + saveable.
    2. Retained rows after transfer/withdrawal/subject change, `[from, to)` same-day transfer across two batches, overall percentage across transfer, and logged guards (no reschedule, `ATTENDANCE_CLASS_KEPT` holiday warning, batch date shrink `409`).
    3. `Absent → Present → Absent` revision-deduped notices, permanent `counters` alert state with `inApp: false` respected, cancel/restore recalculation & fresh alert after recovery, threshold change with no immediate alert burst.
    4. Missed topics (`absent`, `joined_later`), attended-completed removal, `previouslyCovered` separate, `unknown` unmarked classes, opted-out subject excluded, cancel/restore effect, and `percentage: null` for 0 classes.
- **Note**: Full 13-file suite (`76` tests total across `13` files in `server/tests/`) was **not** re-run as a single invocation after the `testTimeout` bump; `71` passed in `task-1670` and the remaining `1` + `4` new tests passed in `task-1744`.
- **Client production build (`task-1737`)**: **PASS** — `built in 13.17s`, `BUILD_EXIT=0`, `HEX_MATCHES=0` (no raw hex outside `client/src/styles/index.css`).
- **Browser check (all 4 roles on `learnnest_test`, Light/Dark, `360x800`)**: **PASS** — zero console errors, zero unexpected `4xx/5xx` requests, zero horizontal overflow at `360x800`:
  - **Teacher (`b41_teacher`)**: `/teacher/attendance` (`1 Unmarked`, `5 Marked`); `/teacher/lectures/6b2f4f099b58624581da8813/log` at `360x800` Dark (`44px` Present/Absent, `48px` Save), marked `Dev Shah` `Absent`, saved, reloaded page and confirmed saved values persisted (`Rev 1`, `Dev Shah` still `Absent`, `Riya Patel` `Present`); `Topics` tab clean (`Cleaning Data` `Completed`).
  - **Admin (`b41_admin`)**: `/admin/attendance` Low Attendance tab (`Dev Shah` `2/6`, `33.3% — Low`), updated threshold to `80` (no immediate alert burst), Classes & Recent tabs clean.
  - **Student (`b41_s1`)**: `/student/attendance` (`33.3%`, Present `2`, Absent `4`, Total `6`, `Data Mining 33.3% — Low`), `Missed Topics & Catch-Up` (`Missed (2)`: `Intro to DM` 2026-12-21 & `Cleaning Data` 2026-12-26; `Previously Covered (1)`: `OLAP Cubes` separate).
  - **Parent (`b41_parent`)**: `/parent/attendance` matched `33.3%`, `By Subject`, `Missed Topics & Catch-Up`, and `Recent Classes`.
- **Test DB cleanup (`cleanup-browser-41.mjs` on `learnnest_test`)**: **PASS** — deleted `attendance: 12`, `settings: 1`, `notifications: 4`, `lectures: 6`, `enrollments: 2`, `batches: 1`, `subjects: 1`, `courses: 1`, `activityLogs: 2`, `counters: 1`, `users: 5`. Both temporary dev/test server daemons stopped.
- **Git secrets check (`git ls-files | Select-String "\.env"`)**: only `client/.env.example` and `server/.env.example` are tracked.

## 6. Not done, known issues, assumptions
- Absent, correction, and low-attendance alerts are **in-app only** in 4.1 (email/WhatsApp delivery deferred).
- `4.2` and `4.3` (live classes, LiveKit, recordings, suggested attendance from live joins) are **not started**.

## 7. Manual steps for you
1. None required for 4.1 — all code, tests, build, 4-role browser check, and `learnnest_test` cleanup are complete.
2. Ready for **Section 4, Prompt 4.2** (LiveKit live classes / trial run) whenever you say.
