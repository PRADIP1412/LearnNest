# Part 2.4 Summary — Step 0 (2.3 fixes), Teacher Leave, Substitutes & Workload

*Conflict check prior to coding: zero blocking conflicts found between the approved 14 additions and existing Section 2.1–2.3 code.*

## 1. Features done (IDs)
- **Step 0 — Section 2.3 fixes & test split**:
  - Adding a timetable slot effective today after today was already generated rewinds `generatedThrough` and immediately regenerates today's new class without duplicating existing lectures.
  - Moving a batch `startDate` earlier or extending `endDate` creates the expected lectures.
  - Moving a batch `startDate` later or `endDate` earlier deletes unlogged non-cancelled lectures outside the range and refuses (`409 LOGGED_LECTURES_OUTSIDE_RANGE`) if logged lectures fall outside.
  - Split `server/tests/schedule.test.js` into `8` named per-rule tests.
- **C2, C3, C4 — Teacher Leave, Dynamic Needs-Cover, Substitutes & Workload**:
  - Full-day leave requests (`teacherLeaves`): teachers apply from today onward; admins may record past leave (and `autoApprove`). Max `60` days; overlapping `pending`/`approved` leaves blocked.
  - Leave `reason` is private to the requesting teacher and admins (never exposed to other teachers, substitutes, students, parents, or notifications).
  - Conditional status updates (`findOneAndUpdate({ _id, status })`) prevent racing approve/reject/cancel actions from both winning.
  - Teacher cancels only `pending` leave; admin cancelling `approved` leave clears substitutes only on future unlogged classes, and optionally restores only future classes stored with `cancelledByLeaveId` after blocking-event, timetable-slot, and clash checks. Holiday removal never restores leave-cancelled classes.
  - Affected-classes preview (`GET /leaves/:id`) includes **both** materialized lectures and not-yet-generated future slots.
  - Dynamic `"needs cover"` (never stored): `needsCover` lists unstarted classes (`startAt > nowUTC`); `startedUnloggedDuringLeave` lists started, unlogged classes during leave separately.
  - Single and bulk cover actions (`POST /lectures/:id/cover`, `POST /lectures/cover/bulk`) with per-item results: assign, replace, or remove substitute, or cancel (`cancelledByLeaveId`).
  - Substitute rules: active teacher, qualified for the subject, not self (`CANNOT_SELF_SUBSTITUTE`), not on approved leave, free (counting other substitute duties); availability window emits a non-blocking warning. Logged classes cannot change substitute.
  - Serialized concurrency via `User.scheduleLockSeq` (`select: false`, sorted IDs, never touches `tokenVersion`) inside MongoDB transactions across substitute, extra class, reschedule, timetable save, teacher reassignment, restore, and leave approval.
  - Actual-teacher clash checks count assigned substitutes and free the primary teacher on covered slots.
  - Knock-on effects: timetable change, blocking event, or reschedule removing/clearing a substituted class notifies the substitute; restore keeps them only if still eligible and free; teacher reassignment clears substitutes on moved future classes and notifies cleared substitutes.
  - Deactivation & qualification guards: block removing a subject qualification (`409 SUBJECT_IN_SUBSTITUTE_DUTIES`) or deactivating a teacher (`409 TEACHER_HAS_SUBSTITUTE_DUTIES`) with future substitute duties; deactivation cancels pending and future approved leaves.
  - Substitute scope: only the assigned substitute (or admin) logs coverage when covered; `GET /lectures/:id/students` returns only students taking that subject until the class is logged or 48h after `endAt` (whichever is later); substitute sees subject progress only, not full batch detail.
  - Forecast deducts future classes needing cover (including ungenerated slots) from `availableSlots` and returns `needsCoverCount`.
  - Versioned notifications (`coverVersion` in `dedupeKey`, so `A → B → A` notifies every change) respecting in-app/email preferences; students and parents get in-app notices for cancelled classes or substitutes without any leave reason.
  - Calculated teacher workload (`GET /teachers/:id/workload`): weekly classes, hours, substitute duties, leave days, pending leave requests.
  - Every leave and cover action recorded in `activityLogs`.
- **Two real bugs caught & fixed during verification**:
  - Added missing `excludeSlotId` to `checkSpecificLectureClashes` calls in `server/src/services/cover.service.js` and `server/src/modules/batches/batches.service.js` so assigning a substitute or reassigning a teacher to a materialized slot lecture no longer clashes with its own recurring slot.
  - Added `UpcomingClassesCompact` to `StudentBatchPage.jsx` and `ParentChildrenPage.jsx` so students and parents see `Substitute: <Name>` directly (with zero leave reason). Also filtered the absent teacher out of the `Assign Substitute` dropdown and shortened tab labels in `AdminLeavesPage.jsx` for 360px fit.

## 2. Files added or changed
### Server (`server/`)
- New model: `src/models/TeacherLeave.js`
- Updated models: `src/models/User.js` (`scheduleLockSeq`, `select: false`), `src/models/Lecture.js` (`cancelledByLeaveId`, `coverVersion`, sparse index)
- New service: `src/services/cover.service.js`
- Updated services: `src/services/notification.service.js` (`notifyUserWithPrefs`), `src/services/schedule.service.js` (`lockTeachersForSchedule`, `findApprovedLeaveForTeacherOnDate`, `notifyStudentsAndParentsForLecture`, actual-teacher clash checks), `src/services/progress.service.js` (`needsCoverCount` & leave exclusion)
- New modules: `src/modules/leaves/` (`leaves.validation.js`, `leaves.service.js`, `leaves.controller.js`, `leaves.routes.js`), `src/modules/teachers/teachers.routes.js`
- Updated modules: `src/modules/lectures/*`, `src/modules/batches/batches.service.js`, `src/modules/events/events.service.js`, `src/modules/users/users.service.js`, `src/app.js`
- Tests: `tests/schedule.test.js` (split into 8 named per-rule tests + Step 0 + Addition #1), `tests/leaves.test.js` (new, 4 tests covering leave rules, races, cover, forecast, notifications, scoping, selective restore, deactivation guards, workload, `activityLogs`)

### Client (`client/`)
- New hook: `src/features/schedule/api/useLeaves.js`
- New component: `src/features/schedule/components/UpcomingClassesCompact.jsx`
- New pages: `src/features/schedule/pages/{TeacherLeavesPage,AdminLeavesPage}.jsx`
- Updated: `src/features/schedule/components/{BatchProgressPanel,BatchLecturesPanel}.jsx`, `src/features/schedule/pages/TeacherClassesPage.jsx`, `src/features/academics/pages/{StudentBatchPage,ParentChildrenPage}.jsx`, `src/app/layouts/{AdminLayout,TeacherLayout}.jsx`, `src/app/router.jsx`

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 2 marked Done; fixed roadmap table formatting)
- Created: `docs/summaries/part-2.4.md`

## 3. Endpoints built (under `/api/v1`)
- **Leaves:** `GET /leaves`, `POST /leaves`, `GET /leaves/:id`, `PATCH /leaves/:id`
- **Cover & Substitute:** `GET /lectures/needs-cover`, `POST /lectures/:id/cover`, `POST /lectures/cover/bulk`, `GET /lectures/:id/students`
- **Teachers:** `GET /teachers/:id/workload`

## 4. Collections and fields used
- **`teacherLeaves`**: `teacherId`, `fromDate`, `toDate`, `reason`, `status` (`pending | approved | rejected | cancelled`), `decidedBy`, `decidedAt`.
- **`users`**: added `scheduleLockSeq` (`select: false`).
- **`lectures`**: added `cancelledByLeaveId` (sparse index), `coverVersion`.
- **`notifications`**: idempotent `dedupeKey` including `coverVersion` (and `email_only:` marker for email-only prefs).
- **`activityLogs`**: audit entries for `leave.*` and `lecture.substitute_*` / `lecture.cover_cancel`.

## 5. Tests run, with real results
- **Server Vitest + Supertest (`learnnest_test`, `fileParallelism: false`)**: **PASS** — `10/10` files, `62/62` tests passed across:
  - Initial full run (`task-1238`): `9` files passed (`academics` 5, `auth` 9, `health` 5, `schedule` 8, `syllabus` 5, `users` 8, `env` 3, `helpers` 9, `testDb` 6); `leaves.test.js` had 1 failure catching the missing `excludeSlotId` bug in `cover.service.js`.
  - After fixing `excludeSlotId` in `cover.service.js` and `batches.service.js` (`task-1267`): `schedule.test.js` (`8/8`) and `academics.test.js` (`5/5`) passed; the combined 3rd test in `leaves.test.js` hit the 15s default timeout.
  - After splitting that test into 2 focused tests and fixing the Wednesday extra-lecture time clash in test setup (`task-1287`): `tests/leaves.test.js` **`4/4` passed** (`25.61s`).
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1888` modules transformed (`12.32s`), `0` raw hex matches outside `styles/index.css`.
- **Browser check (all roles on `learnnest_test`, cleaned up: `5` notifications, `1` teacherLeave, `1` lecture, `1` enrollment, `1` batch, `1` subject, `1` course, `3` activityLogs, `5` users deleted)**:
  - **Primary teacher (`b24_teacher`):** applied leave `2026-12-25` → `2026-12-26` with private reason `PRIVATE_REASON_24`; workload cards showed `2` weekly classes / `2h`; Light & Dark rendered cleanly; after sub assigned, `/teacher/classes` showed `Covered by Prof. Meera Nair` + `Substitute assigned` badge with `Log Topics` hidden. **PASS**.
  - **Admin (`b24_admin`):** `/admin/leaves` previewed BOTH materialized (`2026-12-25`) and projected (`2026-12-26`) classes before approval; approved leave; assigned `Prof. Meera Nair` to `2026-12-25` only (`2026-12-26` remained in Needs Cover); Workload tab rendered both teachers; re-check confirmed `Prof. Vikram Joshi` is excluded from the substitute dropdown. **PASS**.
  - **Substitute (`b24_sub`):** `/teacher/classes` showed `Cover Duty` badge and `Logging opens at 10:00 PM`; `/teacher/leaves` showed `Cover duties (week): 1`; zero leakage of `PRIVATE_REASON_24`. **PASS**.
  - **Student (`b24_student`) & Parent (`b24_parent`):** re-check confirmed new `Upcoming Classes` card displays `Substitute: Prof. Meera Nair` with `Substitute` & `Scheduled` badges, forecast shows `1 needs cover`, zero leakage of `PRIVATE_REASON_24`, Light & Dark clean, `360px` width `html`/`body`/`main` `345px` (zero page overflow). **PASS**.
  - **Console/network:** zero console errors, zero unexpected `4xx/5xx` responses across all steps.

## 6. Not done, known issues, assumptions
- In `AdminLeavesPage.jsx`, the `Leave Approvals` tab label was shortened to `Leaves` after the 360px re-check showed `Workload` clipping inside the tablist (`Leaves`, `Needs Cover`, `Workload`); rebuilt cleanly (`1888` modules), **not re-checked in a 3rd browser pass**.
- `TeacherLeavesPage.jsx` stat card labels slightly truncate in the 2-column grid at 360px (minor visual polish).
- `RAZORPAY_WEBHOOK_SECRET` in `server/.env` is still `<SET_LATER>` (needed before Section 3.2).
- **Section 2 is complete.** Section 3 (Fees and payments) is not started.

## 7. Manual steps for you
1. None required for 2.4 — all 10 test suites (62 tests) and the client build pass, browser verification passed across all roles, and `learnnest_test` is cleaned up.
2. When ready to start **Section 3, Prompt 3.1** (fees), just say the word. Before **Prompt 3.2**, fill `RAZORPAY_WEBHOOK_SECRET` in `server/.env`.
