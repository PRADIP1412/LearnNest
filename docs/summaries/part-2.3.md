# Part 2.3 Summary — Timetable, Calendar, Lectures, Syllabus Sync & Forecast

## 1. Features done (IDs)
- **D3 — Timetable, Lectures, Syllabus Sync & Forecast**:
  - Effective-dated weekly timetable slots on `batches.slots` (`validFrom`, `validTo`). Past effective dates rejected (`400 PAST_EFFECTIVE_DATE`). Changing or removing a slot closes the old slot and inserts a new one; past classes and already-started classes today keep the old timetable.
  - Every slot requires an assigned teacher in `batch.teaching` and `endMin > startMin` on the same day. Cross-batch teacher & batch clash checks across slots and extra/rescheduled lectures; non-blocking availability warnings.
  - Optimistic concurrency (`batch.revision`, `409 REVISION_CONFLICT`) when two admins save timetable concurrently.
  - Lazy, watermarked, idempotent lecture generation (`batch.generatedThrough` IST date + unique partial `{ slotId, date }`) — never relies only on a daily job, never creates before `max(batch.startDate, slot.validFrom)` or after `min(batch.endDate, slot.validTo)`, and reading progress never rescans the full year.
  - Rescheduling a slot lecture keeps the original row as `cancelled` (`rescheduled`) so it is never recreated, and creates a linked extra lecture (`isExtra: true`, `rescheduledFromId`).
  - Teacher reassignment moves strictly future unlogged lectures (`startAt > nowUTC`, `coverageLogged: false`) to the new teacher (clash-checked across all batches); past/started/logged classes keep the old teacher. Subject removal closes active slots and deletes future unlogged lectures while preserving history.
  - Coverage logging (`PUT /lectures/:id/coverage`, replaces `topicId`): allowed only after `startAt`, by assigned/substitute teacher or admin, as `topics: [{ topicId, status: 'completed' | 'partial' }]` or `noNewTopic: true` (`revision | test | doubt | other` + required note). Logged lectures cannot be rescheduled or moved into the future; cancelling/restoring logged lectures is admin-only with explicit `confirmSyllabusEffect: true`.
  - Coverage notes are **staff only** (never returned to students or parents).
  - Past unlogged class workflow: teachers report *"did not happen"* (`POST /lectures/:id/report-cancelled`), admins approve/reject (`POST /lectures/:id/confirm-cancel-request`).
  - Previously covered topics and per-subject target dates stored on `batches`; target defaults to `batch.endDate`, else `"No target"`.
  - Dynamic syllabus progress & forecast (never stored twice): `completed > partial > pending`; `partial` requires at least `1` remaining class; each `(slotId, date)` counts **at most once** even if both blocking event and cancelled; only real extra classes add slots. Status always shown in words (`Completed`, `Partial`, `Pending`, `On track`, `At risk`, `No schedule`, `No target`).
  - Central `syllabusUsage.service.js` now checks `lectures.topics.topicId` and `batches.previouslyCovered.topicId` so syllabus re-uploads automatically retire covered topics.
  - *Missed-topic lists intentionally deferred to Section 4 with attendance.*
- **D4 — Academic Calendar (`events`)**:
  - `blocksClasses`: always `true` for `holiday` (server-enforced); optional for `exam` and `event`.
  - Blocking events cancel matching unlogged lectures (`cancelledByEventId`), keep logged lectures with warnings, affect forecasts, and deleting/shrinking restores **only** lectures that event cancelled (reassigning to overlapping blocking events when present, never restoring manual cancels or reschedules).

## 2. Files added or changed
### Server (`server/`)
- New util: `src/utils/clock.js` (controllable clock + pure IST date/weekday/minutes helpers)
- Updated model: `src/models/Batch.js` (effective-dated `slots`, `previouslyCovered`, `subjectTargets`, `generatedThrough`, `revision`)
- New models: `src/models/Event.js`, `src/models/Lecture.js`
- New services: `src/services/schedule.service.js`, `src/services/progress.service.js`
- New modules:
  - `src/modules/events/` (`events.validation.js`, `events.service.js`, `events.controller.js`, `events.routes.js`)
  - `src/modules/lectures/` (`lectures.validation.js`, `lectures.service.js`, `lectures.controller.js`, `lectures.routes.js`)
- Updated `src/modules/batches/` (`batches.validation.js`, `batches.controller.js`, `batches.routes.js`, `batches.service.js`)
- Updated `src/app.js` (mounted `/api/v1/events`, `/api/v1/lectures`, registered `lectures` & `batch_previously_covered` syllabus usage checkers)
- Tests: added `tests/schedule.test.js`

### Client (`client/`)
- New hooks & utils: `src/features/schedule/api/useSchedule.js`, `src/features/schedule/utils/time.js`
- New components: `src/features/schedule/components/{BatchProgressPanel,BatchTimetablePanel,BatchLecturesPanel,TimetableListCompact}.jsx`
- New pages: `src/features/schedule/pages/{CalendarPage,TeacherClassesPage,QuickLogLecturePage}.jsx`
- Updated: `src/features/academics/pages/{BatchDetailPage,TeacherBatchDetailPage,StudentBatchPage,ParentChildrenPage,AcademicsPage}.jsx`, `src/app/layouts/{AdminLayout,TeacherLayout}.jsx`, `src/app/router.jsx`
- Post-browser-check fix: replaced invalid `helperText` prop with `hint` on `<Input>` in `BatchTimetablePanel.jsx` and `AcademicsPage.jsx` (eliminated React unknown-prop warning); updated `useReportCancelledMutation` cache update in `useSchedule.js`.

### Docs
- Updated: `docs/6_Syllabus_Sync_Rules.md` (v2 matching all overrides), `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md`
- Created: `docs/summaries/part-2.3.md`

## 3. Endpoints built (under `/api/v1`)
- **Batches:** `PUT /batches/:id/slots`, `GET /batches/:id/progress`, `PUT /batches/:id/previously-covered`, `PUT /batches/:id/subject-targets`
- **Events:** `GET /events`, `POST /events`, `PATCH /events/:id`, `DELETE /events/:id`
- **Lectures:** `GET /lectures`, `POST /lectures`, `GET /lectures/:id`, `PATCH /lectures/:id`, `PUT /lectures/:id/coverage`, `POST /lectures/:id/report-cancelled`, `POST /lectures/:id/confirm-cancel-request`

## 4. Collections and fields used
- **`batches`**: `slots [{ _id, day, startMin, endMin, subjectId, validFrom, validTo }]`, `previouslyCovered`, `subjectTargets`, `generatedThrough`, `revision`.
- **`events`**: `title`, `kind`, `blocksClasses`, `fromDate`, `toDate`, `batchIds`, `description`.
- **`lectures`**: `batchId`, `subjectId`, `teacherId`, `substituteTeacherId`, `slotId`, `rescheduledFromId`, `isExtra`, `title`, `date`, `startMin`, `endMin`, `startAt`, `endAt`, `status`, `cancelledByEventId`, `cancelReason`, `cancelRequest`, `coverageLogged`, `topics [{ topicId, status }]`, `noNewTopic`, `noNewTopicKind`, `coverageNote`, `loggedBy`, `loggedAt`.
- **`activityLogs`**: audit entries for timetable, calendar, lecture, coverage, cancel-report, backfill, and target-date mutations.

## 5. Tests run, with real results
- **Full Vitest + Supertest suite (`learnnest_test`, sequential `fileParallelism: false`)**: **PASS** — `9` files, `54/54` tests passed (`152.01s`):
  - `tests/schedule.test.js`: `4` passed (effective-dated slots, past/unassigned/end<=start validation, cross-batch clashes, availability warning, revision `409`, started-today preservation, watermarked generation & IST midnight boundary `18:29Z` vs `18:31Z`, reschedule never recreated, teacher reassignment & subject removal, blocking events & overlapping holidays & selective restore, coverage `startAt` gate, retired topic guard, `coverageNote` staff-only privacy, cancel-report workflow, forecast deduplication, `partial >= 1`, target fallback, `isInUse` registration)
  - `tests/academics.test.js`: `5` passed
  - `tests/syllabus.test.js`: `5` passed
  - `tests/users.test.js`: `8` passed
  - `tests/auth.test.js`: `9` passed
  - `tests/health.test.js`: `5` passed
  - `tests/env.test.js`: `3` passed
  - `tests/helpers.test.js`: `9` passed
  - `tests/testDb.test.js`: `6` passed
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1884` modules transformed (`0` raw hex matches outside `styles/index.css`). *(Rebuilt cleanly after `helperText` → `hint` fix.)*
- **Browser check (all 4 roles on `learnnest_test`, cleaned up: `2` lectures, `1` event, `1` enrollment, `1` batch, `1` subject, `1` course, `4` activityLogs, `4` users deleted)**:
  - **Teacher (`b23_teacher`):** verified `Unlogged Past Classes (1)` banner, reported `2026-12-24` as `"Did not happen"` (`Power outage`), logged `2026-12-25` at **`360x780`** one-thumb quick logger (zero overflow, `44px`/`48px` touch targets, `Completed` + staff note `PRIVATE TEACHER NOTE 23`), verified Dark theme batch timetable & progress (`1/3 topics completed (33%)`, `On track`). **PASS**.
  - **Admin (`b23_admin`):** created holiday `Test Holiday` on `2026-12-28` (`blocksClasses` locked ON), verified Timetable/Lectures/Progress tabs, approved `Power outage` cancel report (`Cancelled: Power outage`), confirmed staff note visible to admin, checked `Set Target Date` and `Previously Covered` modals, toggled Light & Dark themes. **PASS** *(caught `helperText` prop warning on Timetable tab — fixed afterward and rebuilt)*.
  - **Parent (`b23_parent`) & Student (`b23_student` at `360x780` Dark):** verified Weekly Timetable, Upcoming Calendar Events (`Test Holiday`), Syllabus Progress & Forecast (`1/3 topics completed (33%)`, `On track`, statuses in words), zero horizontal overflow, **zero** missed-topic lists, and **zero** leakage of `PRIVATE TEACHER NOTE 23` in DOM or API responses. **PASS**.
  - **Network:** zero unexpected `4xx/5xx` requests across all roles.

## 6. Not done, known issues, assumptions
- The `helperText` → `hint` fix passed `npm --prefix client run build`; it was not re-checked in a second browser pass.
- Missed-topic lists wait for attendance in Section 4.
- Prompt 2.4 (teacher leave and substitutes) is not started.
- `RAZORPAY_WEBHOOK_SECRET` in `server/.env` is still `<SET_LATER>` (needed before Section 3.2).

## 7. Manual steps for you
1. None required for 2.3 — all tests/build passed, browser check passed across all 4 roles, and `learnnest_test` is cleaned up.
2. Ready for **Section 2, Prompt 2.4** (teacher leave and substitutes) whenever you say.
